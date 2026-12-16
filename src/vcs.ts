import { execFile } from "node:child_process"
import { existsSync, realpathSync, statSync } from "node:fs"
import { dirname, join } from "node:path"

const COMMAND_TIMEOUT_MS = 30_000
const COMMAND_MAX_BUFFER = 1024 * 1024
const DETAIL_LIMIT = 800
const MAX_MESSAGE_LENGTH = 2000
const MAX_BRANCH_LENGTH = 100
const MAX_HISTORY = 10

type Provider = "git" | "lore"

interface Repo {
  provider: Provider
  root: string
}

interface RunResult {
  stdout: string
  stderr: string
}

class CommandError extends Error {
  constructor(message: string, readonly exitCode: number | string | null) {
    super(message)
    this.name = "CommandError"
  }
}

function cleanOutput(value: string): string {
  return value.replace(/\u001b\[[0-9;]*m/g, "").trim()
}

function run(command: string, args: string[], cwd: string, readOnly = false): Promise<RunResult> {
  const env: NodeJS.ProcessEnv = { ...process.env, GIT_TERMINAL_PROMPT: "0" }
  if (readOnly) env.GIT_OPTIONAL_LOCKS = "0"

  return new Promise((resolve, reject) => {
    execFile(
      command,
      args,
      {
        cwd,
        env,
        encoding: "utf8",
        timeout: COMMAND_TIMEOUT_MS,
        maxBuffer: COMMAND_MAX_BUFFER,
        windowsHide: true,
      },
      (error, stdout, stderr) => {
        if (!error) {
          resolve({ stdout: stdout ?? "", stderr: stderr ?? "" })
          return
        }
        const code = (error as NodeJS.ErrnoException).code ?? null
        if (code === "ENOENT") {
          reject(new CommandError(`Required command not found on PATH: ${command}`, code))
          return
        }
        if (error.killed) {
          reject(new CommandError(`${command} timed out after ${COMMAND_TIMEOUT_MS} ms.`, null))
          return
        }
        const detail = cleanOutput(stderr ?? "") || cleanOutput(stdout ?? "") || error.message
        const clipped = detail.length > DETAIL_LIMIT ? `${detail.slice(0, DETAIL_LIMIT)}...` : detail
        const suffix = typeof code === "number" ? ` (exit ${code})` : ""
        reject(new CommandError(`${command} failed${suffix}: ${clipped}`, code))
      },
    )
  })
}

function git(root: string, args: string[], readOnly = false): Promise<RunResult> {
  return run("git", args, root, readOnly)
}

async function tryGit(root: string, args: string[], readOnly = false): Promise<RunResult | null> {
  try {
    return await git(root, args, readOnly)
  } catch (error) {
    if (error instanceof CommandError && error.exitCode === 1) return null
    throw error
  }
}

function loreArgs(args: string[]): string[] {
  const separator = args.indexOf("--")
  const flags = ["--offline", "--non-interactive"]
  if (separator === -1) return [...args, ...flags]
  return [...args.slice(0, separator), ...flags, ...args.slice(separator)]
}

function lore(root: string, args: string[]): Promise<RunResult> {
  return run("lore", loreArgs(args), root)
}

function existingDirectory(root: string): string {
  if (typeof root !== "string" || root.trim() === "") throw new Error("A repository directory is required.")
  if (!existsSync(root)) throw new Error(`Directory does not exist: ${root}`)
  let resolved: string
  try {
    resolved = realpathSync(root)
  } catch {
    throw new Error(`Directory cannot be resolved: ${root}`)
  }
  if (!statSync(resolved).isDirectory()) throw new Error(`Not a directory: ${root}`)
  return resolved
}

function detectRepo(root: string): Repo {
  const start = existingDirectory(root)
  for (let dir = start; ; ) {
    if (existsSync(join(dir, ".lore"))) return { provider: "lore", root: dir }
    if (existsSync(join(dir, ".git"))) return { provider: "git", root: dir }
    const parent = dirname(dir)
    if (parent === dir) break
    dir = parent
  }
  throw new Error(`No Git or Epic Lore repository found from ${start}.`)
}

function validateMessage(message: string): string {
  if (typeof message !== "string") throw new Error("Checkpoint message is required.")
  const trimmed = message.trim()
  if (trimmed === "") throw new Error("Checkpoint message is required.")
  if (trimmed.length > MAX_MESSAGE_LENGTH) {
    throw new Error(`Checkpoint message must be at most ${MAX_MESSAGE_LENGTH} characters.`)
  }
  if (trimmed.includes("\0")) throw new Error("Checkpoint message must not contain NUL characters.")
  return trimmed
}

function validateBranchName(name: string): string {
  if (typeof name !== "string" || name.length === 0) throw new Error("Branch name is required.")
  if (name.length > MAX_BRANCH_LENGTH) {
    throw new Error(`Branch name must be at most ${MAX_BRANCH_LENGTH} characters.`)
  }
  if (name !== name.trim()) throw new Error("Branch name must not start or end with whitespace.")
  if (!/^[A-Za-z0-9_][A-Za-z0-9._/-]*$/.test(name)) {
    throw new Error(
      "Branch name may contain only letters, digits, '.', '_', '-' and '/', and must start with a letter, digit, or underscore.",
    )
  }
  if (name === "HEAD" || name === "@") throw new Error(`Reserved branch name: ${name}`)
  if (
    name.endsWith("/") ||
    name.endsWith(".") ||
    name.includes("//") ||
    name.includes("..") ||
    name.includes("@{")
  ) {
    throw new Error(`Unsafe branch name: ${name}`)
  }
  for (const part of name.split("/")) {
    if (!part || part.startsWith(".") || part.endsWith(".") || part.endsWith(".lock")) {
      throw new Error(`Unsafe branch name: ${name}`)
    }
  }
  return name
}

function plural(count: number, singular: string, pluralForm = `${singular}s`): string {
  return `${count} ${count === 1 ? singular : pluralForm}`
}

interface GitStatusInfo {
  branch: string
  head: string | null
  staged: number
  unstaged: number
  untracked: number
  clean: boolean
}

async function readGitStatus(root: string): Promise<GitStatusInfo> {
  const { stdout } = await git(
    root,
    ["status", "--porcelain=v1", "--branch", "--untracked-files=normal"],
    true,
  )
  const lines = stdout.split(/\r?\n/).filter(line => line.length > 0)
  const header = lines[0]?.startsWith("## ") ? lines[0].slice(3) : ""

  let branch = "(unknown)"
  if (header.startsWith("No commits yet on ")) branch = header.slice("No commits yet on ".length)
  else if (header.startsWith("Initial commit on ")) branch = header.slice("Initial commit on ".length)
  else if (header.startsWith("HEAD (no branch)")) branch = "(detached HEAD)"
  else if (header !== "") branch = header.split("...")[0].split(" ")[0] || header

  let staged = 0
  let unstaged = 0
  let untracked = 0
  for (const line of lines) {
    if (line.startsWith("## ")) continue
    if (line.startsWith("??")) {
      untracked += 1
      continue
    }
    if (line.length < 2 || line.startsWith("!!")) continue
    const index = line[0]
    const worktree = line[1]
    if (index !== " " && index !== "?" && index !== "!") staged += 1
    if (worktree !== " " && worktree !== "?" && worktree !== "!") unstaged += 1
  }

  const headResult = await tryGit(root, ["rev-parse", "--verify", "--quiet", "HEAD"], true)
  const head = headResult ? headResult.stdout.trim() || null : null
  return { branch, head, staged, unstaged, untracked, clean: staged + unstaged + untracked === 0 }
}

interface LoreStatusInfo {
  repositoryId: string | null
  branch: string | null
  revision: number | null
  signature: string | null
  staged: number
  unstaged: number
  untracked: number
}

function parseLoreStatus(output: string): LoreStatusInfo {
  const info: LoreStatusInfo = {
    repositoryId: null,
    branch: null,
    revision: null,
    signature: null,
    staged: 0,
    unstaged: 0,
    untracked: 0,
  }
  let section: "staged" | "unstaged" | "untracked" | null = null
  for (const raw of output.split(/\r?\n/)) {
    const line = raw.trimEnd()
    if (line.trim() === "") continue

    const repositoryMatch = /^Repository\s+([0-9a-f]+)\s*$/i.exec(line)
    if (repositoryMatch) {
      info.repositoryId = repositoryMatch[1]
      continue
    }
    const branchMatch = /^On branch (.+?) revision (\d+) -> ([0-9a-f]+)\s*$/i.exec(line)
    if (branchMatch) {
      info.branch = branchMatch[1]
      info.revision = Number(branchMatch[2])
      info.signature = branchMatch[3]
      section = null
      continue
    }
    if (line === "Changes staged for commit:") {
      section = "staged"
      continue
    }
    if (line === "Changes not staged for commit:") {
      section = "unstaged"
      continue
    }
    if (line === "Untracked files:") {
      section = "untracked"
      continue
    }
    if (/^[A-Za-z][A-Za-z ]*:$/.test(line)) {
      section = null
      continue
    }
    if (section && /^[A-Z?] .+/.test(line)) info[section] += 1
  }
  return info
}

async function readLoreStatus(root: string, scan: boolean): Promise<LoreStatusInfo> {
  const args = ["status"]
  if (scan) args.push("--scan", "--dry-run")
  const { stdout } = await lore(root, args)
  return parseLoreStatus(stdout)
}

function shortSignature(signature: string | null): string {
  if (!signature || /^0+$/.test(signature)) return "none"
  return signature.slice(0, 12)
}

export async function inspectVcs(root: string): Promise<string> {
  const repo = detectRepo(root)
  if (repo.provider === "git") {
    const status = await readGitStatus(repo.root)
    return [
      "Repository type: Git (git)",
      `Repository root: ${repo.root}`,
      `Branch: ${status.branch}`,
      `HEAD: ${status.head ?? "none (no commits yet)"}`,
      `Staged for checkpoint: ${status.staged}`,
      `Unstaged changes: ${status.unstaged}`,
      `Untracked files: ${status.untracked}`,
      `Working tree: ${status.clean ? "clean" : "has changes"}`,
    ].join("\n")
  }

  const status = await readLoreStatus(repo.root, true)
  return [
    "Repository type: Epic Lore (lore)",
    `Repository root: ${repo.root}`,
    `Repository ID: ${status.repositoryId ?? "unknown"}`,
    `Branch: ${status.branch ?? "unknown"}`,
    `Revision: ${status.revision ?? "unknown"}`,
    `Signature: ${shortSignature(status.signature)}`,
    `Staged for checkpoint: ${status.staged}`,
    `Unstaged changes: ${status.unstaged}`,
    `Untracked files: ${status.untracked}`,
    `Working tree: ${status.staged + status.unstaged + status.untracked === 0 ? "clean" : "has changes"}`,
  ].join("\n")
}

export async function checkpoint(root: string, message: string): Promise<string> {
  const text = validateMessage(message)
  const repo = detectRepo(root)

  if (repo.provider === "git") {
    const before = await readGitStatus(repo.root)
    if (before.staged === 0) {
      throw new Error(
        "No staged changes to checkpoint. Stage files explicitly first (for example: git add <path>).",
      )
    }
    await git(repo.root, ["commit", "-m", text])
    const after = await readGitStatus(repo.root)
    return `Git checkpoint created on ${after.branch} at ${after.head ?? "HEAD"}: ${text} (${plural(before.staged, "staged entry", "staged entries")} committed).`
  }

  const before = await readLoreStatus(repo.root, false)
  if (before.staged === 0) {
    throw new Error(
      "No staged changes to checkpoint. Stage files explicitly first (for example: lore stage <path>).",
    )
  }
  const { stdout } = await lore(repo.root, ["commit", "--", text])
  const revision = /^Revision\s*:\s*(\d+)\s*$/m.exec(stdout)?.[1]
  const signature = /^Signature\s*:\s*([0-9a-f]+)\s*$/m.exec(stdout)?.[1]
  const branch = before.branch ?? "current branch"
  const target = revision ? `revision ${revision}` : "the new revision"
  const sig = signature ? ` (signature ${signature.slice(0, 12)})` : ""
  return `Lore checkpoint created on ${branch} at ${target}${sig}: ${text} (${plural(before.staged, "staged entry", "staged entries")} committed).`
}

export async function createBranch(root: string, name: string): Promise<string> {
  const branch = validateBranchName(name)
  const repo = detectRepo(root)

  if (repo.provider === "git") {
    await git(repo.root, ["switch", "-c", branch])
    return `Created Git branch "${branch}" and switched to it.`
  }

  const { stdout } = await lore(repo.root, ["branch", "create", "--", branch])
  const revision = /at revision\s+([0-9a-f]+)/i.exec(stdout)?.[1]
  const at = revision ? ` at revision ${revision.slice(0, 12)}` : ""
  return `Created Epic Lore branch "${branch}" and switched to it${at}.`
}

async function gitHistory(root: string): Promise<string[]> {
  const head = await tryGit(root, ["rev-parse", "--verify", "--quiet", "HEAD"], true)
  if (!head) return []
  const { stdout } = await git(
    root,
    [
      "-c",
      "log.showSignature=false",
      "log",
      "--no-color",
      "-n",
      String(MAX_HISTORY),
      "--date=short",
      "--format=%h%x09%ad%x09%s",
    ],
    true,
  )
  return stdout
    .split(/\r?\n/)
    .filter(line => line.length > 0)
    .map(line => {
      const [hash, date, ...rest] = line.split("\t")
      return `- ${hash} (${date}): ${rest.join("\t").trim()}`
    })
}

async function loreHistory(root: string): Promise<string[]> {
  const { stdout } = await lore(root, ["history", String(MAX_HISTORY), "--oneline"])
  return stdout
    .split(/\r?\n/)
    .map(line => line.trim().replace(/\s+/g, " "))
    .filter(line => line.length > 0)
    .slice(0, MAX_HISTORY)
    .map(line => `- ${line}`)
}

export async function recoveryGuide(root: string): Promise<string> {
  const repo = detectRepo(root)

  if (repo.provider === "git") {
    const status = await readGitStatus(repo.root)
    const history = await gitHistory(repo.root)
    return [
      "Recovery guide: Git (local, read-only)",
      "",
      `Repository root: ${repo.root}`,
      `Branch: ${status.branch}`,
      `HEAD: ${status.head ?? "none (no commits yet)"}`,
      `Repository state: ${status.staged} staged, ${status.unstaged} unstaged, ${status.untracked} untracked`,
      "",
      "Recent history (most recent first):",
      ...(history.length > 0 ? history : ["- No checkpoints recorded yet."]),
      "",
      "This guide only reads local metadata; it made no changes to files, history, or remotes.",
      "",
      "Manual recovery steps:",
      "1. Inspect the working tree and recent checkpoints: `git status --short --branch` and `git log --oneline --decorate -10`.",
      "2. Review a checkpoint before using it: `git show --stat <checkpoint>` and `git show <checkpoint>:<path>` to read the saved file snapshot.",
      "3. Back up current work you want to keep (copy files to a backup folder, or checkpoint them manually on a separate branch) before editing files.",
      "4. Copy only the reviewed content you need from the snapshot into your working files, then inspect the result with `git diff`.",
      "5. To continue from an older checkpoint without rewriting existing history, create a new branch manually: `git switch -c recovery/<name> <checkpoint>`.",
      "6. Stage only the intended files explicitly with `git add <path>`, commit manually with `git commit -m \"<message>\"`, and review before sharing changes.",
    ].join("\n")
  }

  const status = await readLoreStatus(repo.root, true)
  const history = await loreHistory(repo.root)
  return [
    "Recovery guide: Epic Lore (local, read-only)",
    "",
    `Repository root: ${repo.root}`,
    `Repository ID: ${status.repositoryId ?? "unknown"}`,
    `Branch: ${status.branch ?? "unknown"}`,
    `Revision: ${status.revision ?? "unknown"}`,
    `Signature: ${shortSignature(status.signature)}`,
    `Repository state: ${status.staged} staged, ${status.unstaged} unstaged, ${status.untracked} untracked`,
    "",
    "Recent history (most recent first):",
    ...(history.length > 0 ? history : ["- No checkpoints recorded yet."]),
    "",
    "This guide only reads local metadata; it made no changes to files, history, or remotes.",
    "",
    "Manual recovery steps:",
    "1. Inspect local state: `lore status --scan --dry-run --offline --non-interactive` and `lore history --oneline --offline --non-interactive`.",
    "2. Review branches and checkpoints: `lore branch list --offline --non-interactive`, `lore branch info <branch> --offline --non-interactive`, `lore revision info <revision> --offline --non-interactive`, and `lore revision diff <revision> --offline --non-interactive`.",
    "3. Back up current work you want to keep (copy files to a backup folder, or record staged work on a separate branch) before editing files.",
    "4. Review a file's past revisions with `lore file history <path> --oneline --offline --non-interactive`, then extract an older version to a separate backup path first: `lore file write --revision <revision> --path <path> --output <backup-path> --offline --non-interactive`.",
    "5. Copy only the reviewed content you need into working files manually, then verify with `lore status --scan --dry-run --offline --non-interactive` and `lore diff --offline --non-interactive` if needed.",
    "6. To isolate recovery work, create a new branch manually with `lore branch create recovery/<name> --offline --non-interactive`, stage only intended files with `lore stage <path>`, and commit manually with `lore commit \"<message>\" --offline --non-interactive`.",
    "7. Review the resulting state before sharing or uploading anything to a remote.",
  ].join("\n")
}
