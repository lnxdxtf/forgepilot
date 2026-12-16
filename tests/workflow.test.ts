import { afterEach, expect, test } from "bun:test"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { pathToFileURL } from "node:url"
import { benchmark, dispatch, finish, launched, reserve, review, start, status, submitted } from "../src/workflow"

const dirs: string[] = []
const moduleUrl = pathToFileURL(join(import.meta.dir, "../src/workflow.ts")).href

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), "forgepilot-workflow-"))
  dirs.push(dir)
  return dir
}

function expectError(action: () => unknown, pattern: RegExp) {
  let caught: unknown
  try {
    action()
  } catch (error) {
    caught = error
  }
  expect(caught).toBeInstanceOf(Error)
  expect((caught as Error).message).toMatch(pattern)
}

function stateFile(root: string, session: string) {
  return join(root, ".opencode", "unreal", "workflows", `${session}.json`)
}

function benchmarkRow(output: string, label: string) {
  const line = output.split("\n").find(entry => entry.startsWith(`${label} |`))
  expect(line).toBeDefined()
  return (line as string).split(" | ")
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true, maxRetries: 3 })
})

test("nested reviews wait for the owning architect, including a DeepSeek to Muse transfer", () => {
  const root = fixture()
  start(root, "ses_main", "Module", "technical", "Review architecture")
  dispatch(root, "ses_main", "director", "architect", "a", "Plan and verify")
  launched(root, "ses_main", "a", "ses_arch", "architect")
  start(root, "ses_arch", "Check", "simple", "Check module")
  submitted(root, "ses_main", "ses_arch")
  expect(() => review(root, "ses_main", "director", "ses_arch", "accept", "OK")).toThrow("unfinished")
  for (const attempt of [1, 2]) {
    dispatch(root, "ses_arch", "architect", "engineer", "b", "Check API", attempt === 2 ? "ses_eng" : undefined)
    launched(root, "ses_arch", "b", "ses_eng", "engineer")
    submitted(root, "ses_arch", "ses_eng")
    review(root, "ses_arch", "architect", "ses_eng", attempt === 1 ? "revise" : "reassign", "Missing output")
  }
  expect(status(root, "ses_arch")).toContain("Launch technician")
  dispatch(root, "ses_arch", "architect", "technician", "c", "[handoff:ses_eng] Verify")
  launched(root, "ses_arch", "c", "ses_muse", "technician")
  submitted(root, "ses_arch", "ses_muse")
  review(root, "ses_arch", "architect", "ses_muse", "accept", "Verified build")
  finish(root, "ses_arch", "Reviewed", "completed")
  review(root, "ses_main", "director", "ses_arch", "accept", "Checked report")
  expect(finish(root, "ses_main", "Integrated", "completed")).toContain("finished")
})

test("upgrades pre-narrative workflows without resetting the shared premium allowance", () => {
  const root = fixture()
  const session = "ses_legacy"
  start(root, session, "Story review", "creative")
  reserve(root, session, "designer")
  const file = stateFile(root, session)
  const state = JSON.parse(readFileSync(file, "utf8"))
  writeFileSync(file, JSON.stringify(state, (key, value) => key === "narrative-director" ? undefined : value))
  expect(reserve(root, session, "narrative-director")).toContain("2/2 used")
  expectError(() => reserve(root, session, "artist"), /limit reached/i)
  finish(root, session, "Reviewed", "completed")
  expect(benchmarkRow(benchmark(root), "total")[6]).toBe("1")
})

test("persists task summaries, lessons, reports, and metrics across processes", () => {
  const root = fixture()
  const session = "ses_alpha"

  expect(start(root, session, "Create lobby", "technical")).toContain("task #1")
  expect(existsSync(stateFile(root, session))).toBeTrue()
  expect(reserve(root, session, "designer")).toContain("1/1 used")
  expect(finish(root, session, "Lobby looks correct", "completed", "Reuse modular kits")).toContain("finished")

  const report = status(root, session)
  expect(report).toContain("Active task:\n  None")
  expect(report).toContain("Create lobby")
  expect(report).toContain("Lobby looks correct")
  expect(report).toContain("Reuse modular kits")
  expect(report).toContain("Completed tasks: 1")
  expect(report).toContain("Premium calls: 1 (designer=1, artist=0, architect=0, narrative-director=0)")
  expect(report).toContain("technical: tasks=1, premiumCalls=1")
  expect(report).toContain("Recent reports:")

  const script =
    `import { status } from ${JSON.stringify(moduleUrl)};` +
    `process.stdout.write(status(${JSON.stringify(root)}, ${JSON.stringify(session)}))`
  const result = Bun.spawnSync([process.execPath, "-e", script])
  expect(result.exitCode).toBe(0)
  expect(result.stdout.toString()).toContain("Lobby looks correct")
  expect(result.stdout.toString()).toContain("Reuse modular kits")
})

test("enforces premium limits per complexity and resets them only for a new task", () => {
  const root = fixture()
  const cases: Array<[string, number]> = [
    ["simple", 0],
    ["technical", 1],
    ["creative", 2],
    ["structural", 3],
  ]
  const agents = ["designer", "artist", "architect"] as const

  for (const [complexity, limit] of cases) {
    const session = `limits-${complexity}`
    expect(start(root, session, `Task ${complexity}`, complexity)).toContain(`premium limit: ${limit}`)

    if (limit === 0) {
      expectError(() => reserve(root, session, "designer"), /limit reached/i)
    } else {
      for (let index = 0; index < limit; index += 1) {
        expect(reserve(root, session, agents[index % agents.length])).toContain(`${index + 1}/${limit} used`)
      }
      expectError(() => reserve(root, session, "designer"), /limit reached/i)
    }

    finish(root, session, `Finished ${complexity}`, "completed")
    expect(status(root, session)).toContain(`Active task:\n  None`)

    start(root, session, `Second ${complexity}`, complexity)
    if (limit === 0) {
      expectError(() => reserve(root, session, "artist"), /limit reached/i)
    } else {
      expect(reserve(root, session, "artist")).toContain(`1/${limit} used`)
    }
  }
})

test("never resets limits on an active task", () => {
  const root = fixture()
  const session = "ses_guard"

  start(root, session, "Active task", "technical")
  expect(reserve(root, session, "designer")).toContain("1/1 used")

  const resumed = start(root, session, "Active task", "technical")
  expect(resumed).toContain("already active")
  expect(resumed).toContain("0 remaining")
  expect(resumed).toContain("kept unchanged")

  expectError(() => start(root, session, "Another task", "structural"), /already active/i)
  expectError(() => start(root, session, "Active task", "structural"), /already active/i)
  expectError(() => reserve(root, session, "artist"), /limit reached/i)

  const report = status(root, session)
  expect(report).toContain("Premium consultations: 1/1 used, 0 remaining")
  expect(report).toContain("#1: Active task")

  finish(root, session, "Done", "completed")
  start(root, session, "Next task", "structural")
  expect(reserve(root, session, "artist")).toContain("1/3 used")
  const nextReport = status(root, session)
  expect(nextReport).toContain("#2: Next task")
  expect(nextReport).toContain("Premium consultations: 1/3 used, 2 remaining")
})

test("validates inputs and protects session file paths", () => {
  const root = fixture()
  const forbiddenSessions = [
    "",
    "../escape",
    "..\\escape",
    "a/b",
    "a\\b",
    "..",
    "a..b",
    "bad id",
    ".hidden",
    "CON",
    "x".repeat(129),
  ]

  for (const session of forbiddenSessions) {
    expectError(() => start(root, session, "Task", "simple"), /session/i)
  }
  expect(existsSync(join(root, ".opencode"))).toBeFalse()
  expect(existsSync(join(dirname(root), "escape.json"))).toBeFalse()

  expectError(() => start(root, "valid", "", "simple"), /task/i)
  expectError(() => start(root, "valid", "Task", "extreme"), /complexity/i)
  expectError(() => start(root, "valid", "x".repeat(4001), "simple"), /maximum length/i)
  expect(existsSync(stateFile(root, "valid"))).toBeFalse()

  expectError(() => status(root, "missing-session"), /not found/i)
  expectError(() => reserve(root, "missing-session", "designer"), /not found/i)
  expectError(() => finish(root, "missing-session", "Summary", "completed"), /not found/i)

  start(root, "valid", "Task", "creative")
  expectError(() => reserve(root, "valid", "producer"), /premium agent/i)
  expectError(() => reserve(root, "missing-session", "producer"), /premium agent/i)
  expectError(() => finish(root, "valid", "", "completed"), /summary/i)
  expectError(() => finish(root, "valid", "Summary", ""), /status/i)
  expectError(() => finish(root, "valid", "Summary", "x".repeat(101)), /maximum length/i)
  expectError(() => finish(root, "valid", "Summary", "completed", "x".repeat(4001)), /maximum length/i)

  // Failed calls leave the active task and its budget intact.
  expect(reserve(root, "valid", "designer")).toContain("1/2 used")
  finish(root, "valid", "Summary", "completed", "Lesson")

  expectError(() => finish(root, "valid", "Again", "completed"), /no active/i)
  expectError(() => reserve(root, "valid", "artist"), /no active/i)
  expectError(() => start(join(root, "missing-root"), "valid", "Task", "simple"), /not accessible/i)
})

test("enforces state size limits, rejects corrupted files, and keeps state recoverable", () => {
  const root = fixture()
  const session = "ses_limits"
  const summary = "y".repeat(8001)

  start(root, session, "Task", "technical")
  expectError(() => finish(root, session, summary, "completed"), /maximum length/i)
  // The failed finish did not close the task.
  expect(status(root, session)).toContain("#1: Task")
  finish(root, session, "Valid summary", "completed")

  writeFileSync(stateFile(root, session), "x".repeat(1024 * 1024 + 1))
  expectError(() => status(root, session), /exceeds the maximum size/i)

  writeFileSync(stateFile(root, session), "{not valid json")
  expectError(() => status(root, session), /corrupted/i)

  writeFileSync(stateFile(root, session), JSON.stringify({ version: 1, session, tasks: [] }))
  expectError(() => status(root, session), /corrupted/i)
})

test("benchmark aggregates calls and durations by complexity without cost", () => {
  const root = fixture()

  start(root, "bench-a", "Task A", "technical")
  reserve(root, "bench-a", "designer")
  finish(root, "bench-a", "Summary A", "completed")

  start(root, "bench-a", "Task B", "creative")
  reserve(root, "bench-a", "designer")
  reserve(root, "bench-a", "architect")
  finish(root, "bench-a", "Summary B", "completed", "Reusable lesson")

  start(root, "bench-b", "Task C", "creative")
  reserve(root, "bench-b", "artist")
  finish(root, "bench-b", "Summary C", "blocked")

  start(root, "bench-b", "Task D", "structural")
  finish(root, "bench-b", "Summary D", "completed")

  const workflows = join(root, ".opencode", "unreal", "workflows")
  writeFileSync(join(workflows, "broken.json"), "{broken")
  writeFileSync(join(workflows, "huge.json"), "x".repeat(1024 * 1024 + 1))
  writeFileSync(join(workflows, "notes.txt"), "ignored")
  mkdirSync(join(workflows, "nested.json"))

  const stateA = JSON.parse(readFileSync(stateFile(root, "bench-a"), "utf8"))
  const stateB = JSON.parse(readFileSync(stateFile(root, "bench-b"), "utf8"))
  const technicalDuration = stateA.tasks[0].durationMs as number
  const creativeDurations = [stateA.tasks[1].durationMs, stateB.tasks[0].durationMs] as number[]
  const creativeTotal = creativeDurations[0] + creativeDurations[1]
  const creativeAverage = Math.round(creativeTotal / 2)
  const structuralDuration = stateB.tasks[1].durationMs as number

  const output = benchmark(root)
  expect(output).toContain("Sessions: 2")
  expect(benchmarkRow(output, "simple")).toEqual(["simple", "0", "0", "0", "0", "0", "0", "0", "0"])
  expect(benchmarkRow(output, "technical")).toEqual([
    "technical",
    "1",
    "1",
    "1",
    "0",
    "0",
    "0",
    String(technicalDuration),
    String(technicalDuration),
  ])
  expect(benchmarkRow(output, "creative")).toEqual([
    "creative",
    "2",
    "3",
    "1",
    "1",
    "1",
    "0",
    String(creativeTotal),
    String(creativeAverage),
  ])
  expect(benchmarkRow(output, "structural")).toEqual([
    "structural",
    "1",
    "0",
    "0",
    "0",
    "0",
    "0",
    String(structuralDuration),
    String(structuralDuration),
  ])

  const totalDuration = technicalDuration + creativeTotal + structuralDuration
  expect(benchmarkRow(output, "total")).toEqual([
    "total",
    "4",
    "4",
    "2",
    "1",
    "1",
    "0",
    String(totalDuration),
    String(Math.round(totalDuration / 4)),
  ])
  expect(output).not.toMatch(/\bcost\b|usd|\$|price/i)

  const empty = fixture()
  const emptyOutput = benchmark(empty)
  expect(emptyOutput).toContain("Sessions: 0")
  expect(benchmarkRow(emptyOutput, "total")).toEqual(["total", "0", "0", "0", "0", "0", "0", "0", "0"])
  expect(existsSync(join(empty, ".opencode"))).toBeFalse()
})

test("serializes concurrent premium reservations across processes", async () => {
  const root = fixture()
  const session = "ses_race"
  start(root, session, "Parallel reservations", "creative")

  const code =
    `import { reserve } from ${JSON.stringify(moduleUrl)};` +
    `const agents = ["designer", "artist", "architect"];` +
    `try { reserve(${JSON.stringify(root)}, ${JSON.stringify(session)}, agents[Number(process.argv[1]) % 3]) }` +
    `catch (error) { if (!/limit reached/i.test(String(error))) { console.error(String(error)); process.exit(2) } process.exit(1) }`
  const workers = Array.from({ length: 6 }, (_, index) =>
    Bun.spawn([process.execPath, "-e", code, String(index)], { stdout: "ignore", stderr: "ignore" }),
  )
  const exitCodes = await Promise.all(workers.map(worker => worker.exited))

  expect(exitCodes.filter(exitCode => exitCode === 0).length).toBe(2)
  expect(exitCodes.filter(exitCode => exitCode === 1).length).toBe(4)

  const report = status(root, session)
  expect(report).toContain("Premium consultations: 2/2 used, 0 remaining")
  const state = JSON.parse(readFileSync(stateFile(root, session), "utf8"))
  const used = state.active.calls.designer + state.active.calls.artist + state.active.calls.architect
  expect(used).toBe(2)

  const workflows = join(root, ".opencode", "unreal", "workflows")
  const leftovers = readdirSync(workflows).filter(name => name.endsWith(".lock") || name.endsWith(".tmp"))
  expect(leftovers).toEqual([])

  finish(root, session, "Done", "completed")
}, 30000)
