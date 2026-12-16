import { randomUUID } from "node:crypto"
import {
  closeSync,
  existsSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs"
import { dirname, isAbsolute, join, relative, resolve } from "node:path"
import { workers } from "./templates"

type Complexity = "simple" | "technical" | "creative" | "structural"
export const PREMIUM_AGENTS = ["designer", "artist", "architect", "narrative-director"] as const
type PremiumAgent = typeof PREMIUM_AGENTS[number]

const COMPLEXITIES: readonly Complexity[] = ["simple", "technical", "creative", "structural"]

const COMPLEXITY_LIMITS: Record<Complexity, number> = {
  simple: 0,
  technical: 1,
  creative: 2,
  structural: 3,
}

const MAX_SESSION_CHARS = 128
const MAX_TASK_CHARS = 4000
const MAX_SUMMARY_CHARS = 8000
const MAX_LESSON_CHARS = 4000
const MAX_STATUS_CHARS = 100
const MAX_TASKS = 40
const MAX_LESSONS = 40
const MAX_STATE_BYTES = 1024 * 1024
const RECENT_ITEMS = 10
const LOCK_TIMEOUT_MS = 15_000
const LOCK_STALE_MS = 10_000
const LOCK_RETRY_MS = 5

type CallCounts = Record<PremiumAgent, number>

interface ComplexityAggregate {
  tasks: number
  durationMs: number
  premiumCalls: number
  calls: CallCounts
}

const phases = ["running", "submitted", "revise", "reassign", "accepted", "blocked"] as const
interface Delivery {
  owner: string
  child: string
  role: string
  contract: string
  phase: typeof phases[number]
  attempt: number
  previous?: string
  notes?: string
}

interface ActiveTask {
  deliveries?: Delivery[]
  plan?: string
  progress?: string
  id: number
  task: string
  complexity: Complexity
  startedAt: string
  startedAtMs: number
  premiumLimit: number
  premiumUsed: number
  calls: CallCounts
}

interface TaskRecord {
  accepted?: number
  id: number
  task: string
  complexity: Complexity
  startedAt: string
  finishedAt: string
  durationMs: number
  status: string
  summary: string
  premiumLimit: number
  premiumUsed: number
  calls: CallCounts
}

interface LessonRecord {
  at: string
  taskId: number
  complexity: Complexity
  text: string
}

interface WorkflowState {
  version: 1
  session: string
  createdAt: string
  updatedAt: string
  nextTaskId: number
  active: ActiveTask | null
  tasks: TaskRecord[]
  lessons: LessonRecord[]
  aggregates: Record<Complexity, ComplexityAggregate>
}

interface StatePaths {
  dir: string
  file: string
  lock: string
}

const SESSION_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]*$/
const RESERVED_WINDOWS_NAME = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function errno(error: unknown): string | undefined {
  return (error as NodeJS.ErrnoException | undefined)?.code
}

function emptyCalls(): CallCounts {
  return { designer: 0, artist: 0, architect: 0, "narrative-director": 0 }
}

function emptyAggregate(): ComplexityAggregate {
  return { tasks: 0, durationMs: 0, premiumCalls: 0, calls: emptyCalls() }
}

function emptyAggregates(): Record<Complexity, ComplexityAggregate> {
  return {
    simple: emptyAggregate(),
    technical: emptyAggregate(),
    creative: emptyAggregate(),
    structural: emptyAggregate(),
  }
}

function cloneCalls(calls: CallCounts): CallCounts {
  return { ...calls }
}

function resolveRoot(root: unknown): string {
  if (typeof root !== "string" || root.trim().length === 0) {
    throw new Error("Project root path is required.")
  }
  let resolved: string
  try {
    resolved = realpathSync(root)
  } catch (error) {
    throw new Error(`Project root is not accessible: ${errorMessage(error)}`)
  }
  try {
    if (!statSync(resolved).isDirectory()) throw new Error("Project root must be a directory.")
  } catch (error) {
    if (error instanceof Error && error.message === "Project root must be a directory.") throw error
    throw new Error(`Project root is not accessible: ${errorMessage(error)}`)
  }
  return resolved
}

function validateSession(session: unknown): string {
  if (typeof session !== "string" || session.length === 0) {
    throw new Error("Session id is required.")
  }
  if (session.length > MAX_SESSION_CHARS) {
    throw new Error(`Session id exceeds the maximum length of ${MAX_SESSION_CHARS} characters.`)
  }
  if (
    !SESSION_PATTERN.test(session) ||
    session.includes("..") ||
    session.endsWith(".") ||
    RESERVED_WINDOWS_NAME.test(session)
  ) {
    throw new Error(
      "Invalid session id. Use letters, digits, dots, underscores, or hyphens without path traversal.",
    )
  }
  return session
}

function requiredText(value: unknown, label: string, max: number): string {
  if (typeof value !== "string") throw new Error(`${label} must be a string.`)
  const text = value.trim()
  if (text.length === 0) throw new Error(`${label} must not be empty.`)
  if (text.length > max) throw new Error(`${label} exceeds the maximum length of ${max} characters.`)
  return text
}

function optionalText(value: unknown, label: string, max: number): string | undefined {
  if (value === undefined || value === null) return undefined
  if (typeof value !== "string") throw new Error(`${label} must be a string.`)
  const text = value.trim()
  if (text.length === 0) return undefined
  if (text.length > max) throw new Error(`${label} exceeds the maximum length of ${max} characters.`)
  return text
}

function parseComplexity(value: unknown): Complexity {
  if (typeof value !== "string") throw new Error("Complexity must be a string.")
  const complexity = value.trim().toLowerCase()
  if (!COMPLEXITIES.includes(complexity as Complexity)) {
    throw new Error("Invalid complexity. Expected simple, technical, creative, or structural.")
  }
  return complexity as Complexity
}

function parsePremiumAgent(value: unknown): PremiumAgent {
  if (typeof value !== "string") throw new Error("Premium agent must be a string.")
  const agent = value.trim().toLowerCase()
  if (!PREMIUM_AGENTS.includes(agent as PremiumAgent)) {
    throw new Error(`Invalid premium agent. Expected one of: ${PREMIUM_AGENTS.join(", ")}.`)
  }
  return agent as PremiumAgent
}

function isInside(base: string, target: string): boolean {
  const rel = relative(base, target)
  return rel.length > 0 && !rel.startsWith("..") && !isAbsolute(rel)
}

function statePaths(root: string, session: string): StatePaths {
  const dir = resolve(root, ".opencode", "unreal", "workflows")
  const file = resolve(dir, `${session}.json`)
  const lock = resolve(dir, `${session}.lock`)
  if (
    !isInside(root, dir) ||
    !isInside(dir, file) ||
    !isInside(dir, lock) ||
    dirname(file) !== dir ||
    dirname(lock) !== dir
  ) {
    throw new Error("Workflow state path escapes the project directory.")
  }
  return { dir, file, lock }
}

function ensureWorkflowsDir(root: string, dir: string): void {
  for (const candidate of [join(root, ".opencode"), join(root, ".opencode", "unreal"), dir]) {
    const info = lstatSync(candidate, { throwIfNoEntry: false })
    if (info?.isSymbolicLink()) throw new Error(`Expected a local directory: ${candidate}`)
    if (info && !info.isDirectory()) throw new Error(`Expected a directory: ${candidate}`)
    if (!info) {
      try {
        mkdirSync(candidate, { recursive: true })
      } catch (error) {
        const current = lstatSync(candidate, { throwIfNoEntry: false })
        if (!current?.isDirectory() || current.isSymbolicLink()) throw error
      }
    }
  }
}

function corrupted(): never {
  throw new Error("Workflow state is corrupted.")
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function isNonNegativeInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0
}

function isComplexity(value: unknown): value is Complexity {
  return typeof value === "string" && COMPLEXITIES.includes(value as Complexity)
}

function validateCalls(value: unknown): CallCounts {
  if (
    !isRecord(value) ||
    !isNonNegativeInteger(value.designer) ||
    !isNonNegativeInteger(value.artist) ||
    !isNonNegativeInteger(value.architect)
  ) {
    corrupted()
  }
  const narrative = value["narrative-director"] === undefined ? 0 : value["narrative-director"]
  if (!isNonNegativeInteger(narrative)) corrupted()
  return { designer: value.designer, artist: value.artist, architect: value.architect, "narrative-director": narrative }
}

function validateActive(value: unknown): ActiveTask | null {
  if (value === null) return null
  if (
    !isRecord(value) ||
    !isNonNegativeInteger(value.id) ||
    value.id < 1 ||
    typeof value.task !== "string" ||
    !isComplexity(value.complexity) ||
    typeof value.startedAt !== "string" ||
    typeof value.startedAtMs !== "number" ||
    !Number.isFinite(value.startedAtMs) ||
    !isNonNegativeInteger(value.premiumLimit) ||
    !isNonNegativeInteger(value.premiumUsed)
  ) {
    corrupted()
  }
  const deliveries = value.deliveries ?? []
  if (!Array.isArray(deliveries) || deliveries.some(d => !d || !phases.includes(d.phase) ||
    ![d.owner, d.child, d.role, d.contract].every(v => typeof v === "string") ||
    ![1, 2, 3].includes(d.attempt))) corrupted()
  return {
    deliveries,
    plan: optionalText(value.plan, "Plan", 3000),
    progress: optionalText(value.progress, "Progress", 3000),
    id: value.id,
    task: value.task,
    complexity: value.complexity,
    startedAt: value.startedAt,
    startedAtMs: value.startedAtMs,
    premiumLimit: value.premiumLimit,
    premiumUsed: value.premiumUsed,
    calls: validateCalls(value.calls),
  }
}

function validateTask(value: unknown): TaskRecord {
  if (
    !isRecord(value) ||
    !isNonNegativeInteger(value.id) ||
    value.id < 1 ||
    typeof value.task !== "string" ||
    !isComplexity(value.complexity) ||
    typeof value.startedAt !== "string" ||
    typeof value.finishedAt !== "string" ||
    !isNonNegativeInteger(value.durationMs) ||
    typeof value.status !== "string" ||
    typeof value.summary !== "string" ||
    !isNonNegativeInteger(value.premiumLimit) ||
    !isNonNegativeInteger(value.premiumUsed)
  ) {
    corrupted()
  }
  return {
    ...(isNonNegativeInteger(value.accepted) ? { accepted: value.accepted } : {}),
    id: value.id,
    task: value.task,
    complexity: value.complexity,
    startedAt: value.startedAt,
    finishedAt: value.finishedAt,
    durationMs: value.durationMs,
    status: value.status,
    summary: value.summary,
    premiumLimit: value.premiumLimit,
    premiumUsed: value.premiumUsed,
    calls: validateCalls(value.calls),
  }
}

function validateLesson(value: unknown): LessonRecord {
  if (
    !isRecord(value) ||
    typeof value.at !== "string" ||
    !isNonNegativeInteger(value.taskId) ||
    value.taskId < 1 ||
    !isComplexity(value.complexity) ||
    typeof value.text !== "string"
  ) {
    corrupted()
  }
  return {
    at: value.at,
    taskId: value.taskId,
    complexity: value.complexity,
    text: value.text,
  }
}

function validateAggregate(value: unknown): ComplexityAggregate {
  if (
    !isRecord(value) ||
    !isNonNegativeInteger(value.tasks) ||
    !isNonNegativeInteger(value.durationMs) ||
    !isNonNegativeInteger(value.premiumCalls)
  ) {
    corrupted()
  }
  return {
    tasks: value.tasks,
    durationMs: value.durationMs,
    premiumCalls: value.premiumCalls,
    calls: validateCalls(value.calls),
  }
}

function validateState(value: unknown, session: string): WorkflowState {
  if (
    !isRecord(value) ||
    value.version !== 1 ||
    value.session !== session ||
    typeof value.createdAt !== "string" ||
    typeof value.updatedAt !== "string" ||
    !isNonNegativeInteger(value.nextTaskId) ||
    value.nextTaskId < 1 ||
    !Array.isArray(value.tasks) ||
    !Array.isArray(value.lessons) ||
    !isRecord(value.aggregates)
  ) {
    corrupted()
  }
  const aggregates = emptyAggregates()
  for (const complexity of COMPLEXITIES) {
    aggregates[complexity] = validateAggregate(value.aggregates[complexity])
  }
  return {
    version: 1,
    session,
    createdAt: value.createdAt,
    updatedAt: value.updatedAt,
    nextTaskId: value.nextTaskId,
    active: validateActive(value.active),
    tasks: value.tasks.map(validateTask),
    lessons: value.lessons.map(validateLesson),
    aggregates,
  }
}

function createState(session: string, now: Date): WorkflowState {
  const iso = now.toISOString()
  return {
    version: 1,
    session,
    createdAt: iso,
    updatedAt: iso,
    nextTaskId: 1,
    active: null,
    tasks: [],
    lessons: [],
    aggregates: emptyAggregates(),
  }
}

function readState(file: string, session: string): WorkflowState {
  let info
  try {
    info = lstatSync(file)
  } catch (error) {
    if (errno(error) === "ENOENT") {
      throw new Error(`Workflow session "${session}" was not found.`)
    }
    throw new Error(`Could not read workflow session "${session}": ${errorMessage(error)}`)
  }
  if (info.isSymbolicLink()) throw new Error("Workflow state file must not be a symbolic link.")
  if (!info.isFile()) throw new Error("Workflow state path is not a regular file.")
  if (info.size > MAX_STATE_BYTES) {
    throw new Error(`Workflow state file exceeds the maximum size of ${MAX_STATE_BYTES} bytes.`)
  }
  let raw: string
  try {
    raw = readFileSync(file, "utf8")
  } catch (error) {
    throw new Error(`Could not read workflow session "${session}": ${errorMessage(error)}`)
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    throw new Error("Workflow state is corrupted.")
  }
  return validateState(parsed, session)
}

function writeState(file: string, state: WorkflowState): void {
  const serialized = JSON.stringify(state, null, 2) + "\n"
  if (Buffer.byteLength(serialized, "utf8") > MAX_STATE_BYTES) {
    throw new Error(`Workflow state exceeds the maximum size of ${MAX_STATE_BYTES} bytes.`)
  }
  const temp = join(dirname(file), `.${randomUUID()}.tmp`)
  try {
    writeFileSync(temp, serialized, { encoding: "utf8", flag: "wx", mode: 0o600 })
    renameSync(temp, file)
  } catch (error) {
    throw new Error(`Could not save workflow state: ${errorMessage(error)}`)
  } finally {
    try {
      rmSync(temp, { force: true })
    } catch {
      // Best-effort temporary file cleanup.
    }
  }
}

function sleepSync(ms: number): void {
  const view = new Int32Array(new SharedArrayBuffer(4))
  Atomics.wait(view, 0, 0, ms)
}

function acquireLock(lockPath: string): number {
  const deadline = Date.now() + LOCK_TIMEOUT_MS
  for (;;) {
    try {
      return openSync(lockPath, "wx", 0o600)
    } catch (error) {
      if (errno(error) !== "EEXIST") {
        throw new Error(`Could not lock workflow state: ${errorMessage(error)}`)
      }
      let info
      try {
        info = lstatSync(lockPath)
      } catch (statError) {
        if (errno(statError) === "ENOENT") continue
        throw new Error(`Could not inspect workflow lock: ${errorMessage(statError)}`)
      }
      if (info.isSymbolicLink() || !info.isFile()) {
        throw new Error("Workflow lock path is invalid.")
      }
      if (Date.now() - info.mtimeMs > LOCK_STALE_MS) {
        try {
          unlinkSync(lockPath)
        } catch (unlinkError) {
          if (errno(unlinkError) !== "ENOENT") {
            throw new Error(`Could not clear stale workflow lock: ${errorMessage(unlinkError)}`)
          }
        }
        continue
      }
      if (Date.now() >= deadline) {
        throw new Error("Timed out waiting for the workflow session lock.")
      }
      sleepSync(LOCK_RETRY_MS)
    }
  }
}

function withSessionLock<T>(lockPath: string, action: () => T): T {
  const fd = acquireLock(lockPath)
  try {
    return action()
  } finally {
    try {
      closeSync(fd)
    } catch {
      // Ignore close errors while releasing the lock.
    }
    try {
      unlinkSync(lockPath)
    } catch {
      // Ignore unlink errors while releasing the lock.
    }
  }
}

function formatCalls(calls: CallCounts): string {
  return PREMIUM_AGENTS.map(role => `${role}=${calls[role]}`).join(", ")
}

function formatRemaining(active: ActiveTask): { limit: number; remaining: number } {
  const limit = COMPLEXITY_LIMITS[active.complexity]
  return { limit, remaining: Math.max(0, limit - active.premiumUsed) }
}

export function start(root: string, session: string, task: string, complexity: string, plan?: string): string {
  const base = resolveRoot(root)
  const sid = validateSession(session)
  const taskText = requiredText(task, "Task", MAX_TASK_CHARS)
  const level = parseComplexity(complexity)
  const paths = statePaths(base, sid)
  ensureWorkflowsDir(base, paths.dir)

  return withSessionLock(paths.lock, () => {
    const now = new Date()
    const existing = lstatSync(paths.file, { throwIfNoEntry: false })
    const state = existing ? readState(paths.file, sid) : createState(sid, now)

    if (state.active) {
      if (state.active.task === taskText && state.active.complexity === level) {
        const { limit, remaining } = formatRemaining(state.active)
        return (
          `Workflow task #${state.active.id} is already active for session "${sid}" ` +
          `(complexity: ${state.active.complexity}, premium consultations: ${state.active.premiumUsed}/${limit} used, ` +
          `${remaining} remaining). Active task and limits were kept unchanged.`
        )
      }
      throw new Error(
        `A workflow task is already active for session "${sid}". Finish it before starting another task.`,
      )
    }

    const id = state.nextTaskId
    const limit = COMPLEXITY_LIMITS[level]
    state.nextTaskId = id + 1
    state.active = {
      plan: optionalText(plan, "Plan", 3000),
      id,
      task: taskText,
      complexity: level,
      startedAt: now.toISOString(),
      startedAtMs: now.getTime(),
      premiumLimit: limit,
      premiumUsed: 0,
      calls: emptyCalls(),
    }
    state.updatedAt = now.toISOString()
    writeState(paths.file, state)

    return (
      `Workflow task #${id} started for session "${sid}" ` +
      `(complexity: ${level}, premium limit: ${limit}, remaining: ${limit}). Task: ${taskText}`
    )
  })
}

export function progress(root: string, session: string, snapshot: string, plan?: string): string {
  const sid = validateSession(session)
  const paths = statePaths(resolveRoot(root), sid)
  ensureWorkflowsDir(resolveRoot(root), paths.dir)
  return withSessionLock(paths.lock, () => {
    const state = readState(paths.file, sid)
    if (!state.active) throw new Error("Start a workflow before recording progress.")
    state.active.progress = requiredText(snapshot, "Progress", 3000)
    state.active.plan = optionalText(plan, "Plan", 3000) ?? state.active.plan
    state.updatedAt = new Date().toISOString()
    writeState(paths.file, state)
    return `Saved progress for task #${state.active.id}. ${formatRemaining(state.active).remaining} premium consultations remaining.`
  })
}

export function reserve(root: string, session: string, agent: string): string {
  const base = resolveRoot(root)
  const sid = validateSession(session)
  const role = parsePremiumAgent(agent)
  const paths = statePaths(base, sid)
  ensureWorkflowsDir(base, paths.dir)

  return withSessionLock(paths.lock, () => {
    const state = readState(paths.file, sid)
    const active = state.active
    if (!active) {
      throw new Error(
        `No active workflow task for session "${sid}". Start a task before reserving a premium consultation.`,
      )
    }
    const limit = COMPLEXITY_LIMITS[active.complexity]
    if (active.premiumUsed >= limit) {
      throw new Error(
        `Premium consultation limit reached for this ${active.complexity} task ` +
          `(${active.premiumUsed}/${limit} used).`,
      )
    }
    active.premiumUsed += 1
    active.calls[role] += 1
    state.updatedAt = new Date().toISOString()
    writeState(paths.file, state)
    const remaining = limit - active.premiumUsed
    return (
      `Reserved ${role} consultation for session "${sid}" ` +
      `(${active.premiumUsed}/${limit} used, ${remaining} remaining).`
    )
  })
}

function updateDeliveries(root: string, session: string, change: (rows: Delivery[]) => string, optional = false) {
  const paths = statePaths(resolveRoot(root), validateSession(session))
  if (optional && (!existsSync(paths.file) || !readState(paths.file, session).active?.deliveries?.length)) return ""
  ensureWorkflowsDir(resolveRoot(root), paths.dir)
  return withSessionLock(paths.lock, () => {
    const state = readState(paths.file, session)
    if (!state.active) {
      if (optional) return ""
      throw new Error("Use forgepilot_start before delegation.")
    }
    if (!optional && !state.active.plan) throw new Error("Save a plan with forgepilot_progress before delegation.")
    const result = change(state.active.deliveries ??= [])
    if (result) {
      state.updatedAt = new Date().toISOString()
      writeState(paths.file, state)
    }
    return result
  })
}

function alternate(role: string) {
  if (!Object.hasOwn(workers, role)) throw new Error("Only Muse and DeepSeek workers may switch.")
  return workers[role] === workers.tester ? "engineer" : "technician"
}

// Reserve before the asynchronous launch. Bind the real child ID in execute.after.
export function dispatch(root: string, session: string, owner: string, role: string, call: string, prompt: string, resume?: string) {
  return updateDeliveries(root, session, rows => {
    const from = prompt.match(/^\[handoff:(ses_[\w-]+)\]/)?.[1]
    if (resume || from) {
      const row = rows.find(d => d.child === (resume ?? from))
      if (!row || row.owner !== owner || (resume && from)) throw new Error("Unknown delivery or wrong reviewer.")
      if (resume ? row.phase !== "revise" || role !== row.role
        : row.phase !== "reassign" || role !== alternate(row.role)) throw new Error("Wrong retry session, role or review state.")
      row.previous = row.child
      row.child = call
      row.phase = "running"
      row.attempt++
      return `${row.contract}\nReview: ${row.notes}\n${prompt}`
    }
    if (prompt.startsWith("[handoff:")) throw new Error("Invalid handoff.")
    const contract = requiredText(prompt, "Delegation contract", 6000)
    if (rows.some(d => d.contract === contract)) throw new Error("Duplicate contract. Review the existing delivery.")
    rows.push({ owner, role, child: call, phase: "running", contract, attempt: 1 })
    return contract
  })
}

export function launched(root: string, session: string, call: string, child?: string, role?: string) {
  updateDeliveries(root, session, rows => {
    const row = rows.find(d => d.child === call)
    if (!row) return ""
    if (child && role) {
      row.child = child
      row.role = role
    } else if (row.previous) {
      row.phase = row.attempt === 2 ? "revise" : "reassign"
      row.child = row.previous
      row.attempt--
    } else rows.splice(rows.indexOf(row), 1)
    return "updated"
  }, true)
}

export function submitted(root: string, session: string, child: string) {
  updateDeliveries(root, session, rows => {
    const row = rows.find(d => d.child === child)
    if (!row || row.phase !== "running") return ""
    row.phase = "submitted"
    return "submitted"
  }, true)
}

export function review(root: string, session: string, owner: string, child: string, decision: string, notes: string) {
  return updateDeliveries(root, session, rows => {
    const row = rows.find(d => d.child === child)
    if (!row || row.owner !== owner || row.phase !== "submitted") throw new Error("Only the delegating agent can review a submitted child in this session.")
    row.notes = requiredText(notes, "Review notes", 1000)
    if (decision === "accept") {
      const file = statePaths(resolveRoot(root), validateSession(child)).file
      const nested = existsSync(file) ? readState(file, child) : undefined
      if (nested?.active || nested?.tasks.at(-1)?.status === "blocked") throw new Error("Child workflow is unfinished or blocked.")
      row.phase = "accepted"
    } else if (decision === "block") row.phase = "blocked"
    else if (decision === "revise" && row.attempt === 1) {
      row.phase = "revise"
      return `Resume subagent sessionID ${child} with targeted corrections.`
    } else if (decision === "reassign" && row.attempt === 2) {
      const role = alternate(row.role)
      row.phase = "reassign"
      return `Launch ${role} with prompt starting [handoff:${child}] followed by evidence paths. Original contract and review will be included. Final attempt.`
    } else throw new Error("One revision, then one worker switch only. Accept verified work or block.")
    return row.phase
  })
}

export function finish(
  root: string,
  session: string,
  summary: string,
  status: string,
  lesson?: string,
): string {
  const base = resolveRoot(root)
  const sid = validateSession(session)
  const summaryText = requiredText(summary, "Summary", MAX_SUMMARY_CHARS)
  const statusText = requiredText(status, "Status", MAX_STATUS_CHARS)
  const lessonText = optionalText(lesson, "Lesson", MAX_LESSON_CHARS)
  const paths = statePaths(base, sid)
  ensureWorkflowsDir(base, paths.dir)

  return withSessionLock(paths.lock, () => {
    const state = readState(paths.file, sid)
    const active = state.active
    if (!active) {
      throw new Error(`No active workflow task for session "${sid}".`)
    }
    const deliveries = active.deliveries ?? []
    if (statusText !== "blocked" && deliveries.some(d => d.phase !== "accepted"))
      throw new Error("Review and accept every delivery before completion, or finish as blocked.")
    const now = new Date()
    const durationMs = Math.max(0, now.getTime() - active.startedAtMs)
    const limit = COMPLEXITY_LIMITS[active.complexity]
    const calls = cloneCalls(active.calls)
    const record: TaskRecord = {
      accepted: deliveries.filter(d => d.phase === "accepted").length,
      id: active.id,
      task: active.task,
      complexity: active.complexity,
      startedAt: active.startedAt,
      finishedAt: now.toISOString(),
      durationMs,
      status: statusText,
      summary: summaryText,
      premiumLimit: limit,
      premiumUsed: active.premiumUsed,
      calls,
    }

    state.tasks.push(record)
    if (state.tasks.length > MAX_TASKS) state.tasks = state.tasks.slice(-MAX_TASKS)

    if (lessonText) {
      state.lessons.push({
        at: record.finishedAt,
        taskId: record.id,
        complexity: record.complexity,
        text: lessonText,
      })
      if (state.lessons.length > MAX_LESSONS) state.lessons = state.lessons.slice(-MAX_LESSONS)
    }

    const aggregate = state.aggregates[record.complexity]
    aggregate.tasks += 1
    aggregate.durationMs += durationMs
    aggregate.premiumCalls += record.premiumUsed
    for (const role of PREMIUM_AGENTS) aggregate.calls[role] += calls[role]

    state.active = null
    state.updatedAt = record.finishedAt
    writeState(paths.file, state)

    return (
      `Workflow task #${record.id} finished for session "${sid}" ` +
      `(status: ${statusText}, duration: ${durationMs} ms, premium consultations: ` +
      `${record.premiumUsed}/${limit} [${formatCalls(calls)}])` +
      `${lessonText ? "; lesson recorded" : ""}.`
    )
  })
}

function sumAggregates(aggregates: Record<Complexity, ComplexityAggregate>) {
  let tasks = 0
  let durationMs = 0
  let premiumCalls = 0
  const calls = emptyCalls()
  for (const complexity of COMPLEXITIES) {
    const aggregate = aggregates[complexity]
    tasks += aggregate.tasks
    durationMs += aggregate.durationMs
    premiumCalls += aggregate.premiumCalls
    for (const role of PREMIUM_AGENTS) calls[role] += aggregate.calls[role]
  }
  return { tasks, durationMs, premiumCalls, calls }
}

function formatStatus(state: WorkflowState): string {
  const lines: string[] = [
    `Workflow status for session "${state.session}"`,
    `Created: ${state.createdAt} | Updated: ${state.updatedAt}`,
    "",
    "Active task:",
  ]
  if (state.active) {
    const active = state.active
    const { limit, remaining } = formatRemaining(active)
    lines.push(`  #${active.id}: ${active.task}`)
    if (active.plan) lines.push(`  Phase plan: ${active.plan}`)
    if (active.progress) lines.push(`  Latest progress: ${active.progress}`)
    for (const d of active.deliveries ?? []) {
      lines.push(`  ${d.owner} → ${d.role} ${d.child}: ${d.phase} (${d.attempt}/3) ${d.notes ?? ""}`)
      if (d.phase === "reassign") lines.push(`  Launch ${alternate(d.role)} with [handoff:${d.child}]`)
    }
    lines.push(`  Complexity: ${active.complexity}; started: ${active.startedAt}`)
    lines.push(
      `  Premium consultations: ${active.premiumUsed}/${limit} used, ${remaining} remaining ` +
        `(${formatCalls(active.calls)})`,
    )
  } else {
    lines.push("  None")
  }
  lines.push(
    "  Premium limits per task: " +
      COMPLEXITIES.map(complexity => `${complexity} ${COMPLEXITY_LIMITS[complexity]}`).join(", ") +
      ".",
  )

  const totals = sumAggregates(state.aggregates)
  lines.push("", "Metrics:")
  lines.push(`  Completed tasks: ${totals.tasks}`)
  lines.push(`  Total duration: ${totals.durationMs} ms`)
  lines.push(
    `  Average duration: ${totals.tasks > 0 ? Math.round(totals.durationMs / totals.tasks) : 0} ms`,
  )
  lines.push(`  Premium calls: ${totals.premiumCalls} (${formatCalls(totals.calls)})`)
  for (const complexity of COMPLEXITIES) {
    const aggregate = state.aggregates[complexity]
    const average = aggregate.tasks > 0 ? Math.round(aggregate.durationMs / aggregate.tasks) : 0
    lines.push(
      `  ${complexity}: tasks=${aggregate.tasks}, premiumCalls=${aggregate.premiumCalls}, ` +
        `durationMs=${aggregate.durationMs}, avgDurationMs=${average}`,
    )
  }

  const recentTasks = state.tasks.slice(-RECENT_ITEMS).reverse()
  lines.push("", "Recent summaries:")
  if (recentTasks.length === 0) lines.push("  (none)")
  for (const task of recentTasks) {
    lines.push(`  - [${task.status}, ${task.complexity}, ${task.durationMs} ms] ${task.summary}`)
  }

  const recentLessons = state.lessons.slice(-RECENT_ITEMS).reverse()
  lines.push("", "Lessons:")
  if (recentLessons.length === 0) lines.push("  (none)")
  for (const lesson of recentLessons) {
    lines.push(`  - [task #${lesson.taskId}, ${lesson.complexity}] ${lesson.text}`)
  }

  lines.push("", "Recent reports:")
  if (recentTasks.length === 0) lines.push("  (none)")
  for (const task of recentTasks) {
    lines.push(
      `  - Task #${task.id} [${task.complexity}] ${task.status}: duration=${task.durationMs} ms, ` +
        `premiumCalls=${task.premiumUsed}/${task.premiumLimit} (${formatCalls(task.calls)}), ` +
        `started=${task.startedAt}, finished=${task.finishedAt}, task=${task.task}`,
    )
  }

  return lines.join("\n")
}

export function status(root: string, session: string): string {
  const base = resolveRoot(root)
  const sid = validateSession(session)
  const paths = statePaths(base, sid)
  const state = readState(paths.file, sid)
  return formatStatus(state)
}

export function taskKey(root: string, session: string) {
  const sid = validateSession(session)
  const state = readState(statePaths(resolveRoot(root), sid).file, sid)
  if (!state.active) throw new Error("Start a workflow before recording visual evidence.")
  return `${sid}:${state.active.id}`
}

export function projectStatus(root: string, session: string) {
  const base = resolveRoot(root)
  const files = listSessionFiles(base)
  const lines = [files.some(entry => entry.session === session) ? status(base, session) : "No active task in this session."]
  const others = files.filter(entry => entry.session !== session)
    .sort((a, b) => lstatSync(b.file).mtimeMs - lstatSync(a.file).mtimeMs).slice(0, 3)
  for (const entry of others) {
    try {
      const state = readState(entry.file, entry.session)
      lines.push(`Related session ${entry.session} (reference only):`)
      if (state.active) lines.push(`In progress: ${state.active.task.slice(0, 300)}`)
      for (const task of state.tasks.slice(-2)) lines.push(`${task.status}: ${task.summary.slice(0, 400)}`)
      for (const lesson of state.lessons.slice(-2)) lines.push(`Lesson: ${lesson.text.slice(0, 300)}`)
    } catch {
      lines.push("Skipped unreadable session.")
    }
  }
  return lines.join("\n")
}

function listSessionFiles(root: string): Array<{ file: string; session: string }> {
  const dir = join(root, ".opencode", "unreal", "workflows")
  for (const candidate of [join(root, ".opencode"), join(root, ".opencode", "unreal"), dir]) {
    const info = lstatSync(candidate, { throwIfNoEntry: false })
    if (!info) return []
    if (info.isSymbolicLink()) throw new Error(`Expected a local directory: ${candidate}`)
    if (!info.isDirectory()) throw new Error(`Expected a directory: ${candidate}`)
  }
  const files: Array<{ file: string; session: string }> = []
  for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    if (!entry.isFile() || entry.isSymbolicLink() || !entry.name.endsWith(".json")) continue
    const session = entry.name.slice(0, -".json".length)
    try {
      if (validateSession(session) !== session) continue
    } catch {
      continue
    }
    files.push({ file: join(dir, entry.name), session })
  }
  return files
}

function addAggregate(target: ComplexityAggregate, source: ComplexityAggregate): void {
  target.tasks += source.tasks
  target.durationMs += source.durationMs
  target.premiumCalls += source.premiumCalls
  for (const role of PREMIUM_AGENTS) target.calls[role] += source.calls[role]
}

export function benchmark(root: string): string {
  const base = resolveRoot(root)
  const totals = emptyAggregates()
  let sessions = 0
  for (const entry of listSessionFiles(base)) {
    try {
      const state = readState(entry.file, entry.session)
      sessions += 1
      for (const complexity of COMPLEXITIES) {
        addAggregate(totals[complexity], state.aggregates[complexity])
      }
    } catch {
      // Ignore unrelated, oversized, or corrupted files instead of skewing the report.
    }
  }

  const lines: string[] = [
    "Workflow benchmark (completed tasks by complexity; calls and duration only)",
    `Sessions: ${sessions}`,
    "Complexity | Tasks | Premium calls | Designer | Artist | Architect | Narrative director | Total duration (ms) | Average duration (ms)",
  ]
  const overall = emptyAggregate()
  for (const complexity of COMPLEXITIES) {
    const aggregate = totals[complexity]
    addAggregate(overall, aggregate)
    lines.push(
      `${complexity} | ${aggregate.tasks} | ${aggregate.premiumCalls} | ${aggregate.calls.designer} | ` +
        `${aggregate.calls.artist} | ${aggregate.calls.architect} | ${aggregate.calls["narrative-director"]} | ${aggregate.durationMs} | ` +
        `${aggregate.tasks > 0 ? Math.round(aggregate.durationMs / aggregate.tasks) : 0}`,
    )
  }
  lines.push(
    `total | ${overall.tasks} | ${overall.premiumCalls} | ${overall.calls.designer} | ` +
      `${overall.calls.artist} | ${overall.calls.architect} | ${overall.calls["narrative-director"]} | ${overall.durationMs} | ` +
      `${overall.tasks > 0 ? Math.round(overall.durationMs / overall.tasks) : 0}`,
  )
  return lines.join("\n")
}
