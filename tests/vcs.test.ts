import { afterEach, expect, test } from "bun:test"
import { execFileSync } from "node:child_process"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { checkpoint, createBranch, inspectVcs, recoveryGuide } from "../src/vcs"

const dirs: string[] = []
const hasGit = !!Bun.which("git")
const hasLore = !!Bun.which("lore")

afterEach(() => {
  for (const dir of dirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }
})

function tempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  dirs.push(dir)
  return dir
}

function writeProjectFile(dir: string, path: string, content: string) {
  mkdirSync(dirname(join(dir, path)), { recursive: true })
  writeFileSync(join(dir, path), content)
}

function run(cwd: string, command: string, args: string[]): string {
  return execFileSync(command, args, {
    cwd,
    encoding: "utf8",
    stdio: "pipe",
    timeout: 30_000,
    maxBuffer: 1024 * 1024,
  })
}

function git(cwd: string, ...args: string[]): string {
  return run(cwd, "git", args)
}

function initGitRepo(): string {
  const dir = tempDir("forgepilot-vcs-git-")
  git(dir, "init", "-b", "main")
  git(dir, "config", "user.name", "ForgePilot Test")
  git(dir, "config", "user.email", "forgepilot@example.invalid")
  git(dir, "config", "commit.gpgsign", "false")
  return dir
}

function makeGitRepo(): string {
  const dir = initGitRepo()
  writeProjectFile(dir, "a.txt", "one\n")
  git(dir, "add", "a.txt")
  git(dir, "commit", "-m", "initial")
  return dir
}

function lore(dir: string, ...args: string[]): string {
  return run(dir, "lore", args)
}

function loreBranchNames(output: string): string[] {
  return output
    .split(/\r?\n/)
    .map(line => line.trim())
    .filter(line => line !== "" && !line.endsWith(":") && !line.startsWith("No local branches found"))
    .map(line => line.replace(/^\*\s*/, ""))
    .sort()
}

function makeLoreRepo(): string {
  const dir = tempDir("forgepilot-vcs-lore-")
  writeProjectFile(dir, "a.txt", "one\n")
  lore(dir, "repository", "create", "--offline", "--non-interactive")
  lore(dir, "stage", "a.txt", "--offline", "--non-interactive")
  lore(dir, "commit", "--offline", "--non-interactive", "--", "initial")
  return dir
}

const invalidBranchNames = [
  "",
  " ",
  "-bad",
  "--amend",
  "bad name",
  "a..b",
  "foo/",
  "foo//bar",
  ".hidden",
  "bad~name",
  "bad^name",
  "bad:name",
  "bad?name",
  "bad*name",
  "bad[name",
  "x.lock",
  "a@{b}",
  "HEAD",
  "@",
  "trail.",
  "a/b.lock",
]

test.skipIf(!hasGit)("Git inspect reports changes and checkpoint commits only staged files", async () => {
  const dir = makeGitRepo()
  writeProjectFile(dir, "a.txt", "worktree change\n")
  writeProjectFile(dir, "untracked.txt", "untracked\n")
  writeProjectFile(dir, "staged.txt", "staged\n")
  git(dir, "add", "staged.txt")

  const inspected = await inspectVcs(dir)
  expect(inspected).toContain("Git (git)")
  expect(inspected).toContain("Branch: main")
  expect(inspected).toContain("Staged for checkpoint: 1")
  expect(inspected).toContain("Unstaged changes: 1")
  expect(inspected).toContain("Untracked files: 1")

  const result = await checkpoint(dir, "checkpoint staged only")
  expect(result).toContain("main")
  expect(result).toContain("checkpoint staged only")
  expect(git(dir, "log", "-1", "--pretty=%s").trim()).toBe("checkpoint staged only")
  expect(git(dir, "show", "--name-only", "--pretty=format:", "HEAD").trim().split(/\r?\n/)).toEqual([
    "staged.txt",
  ])
  expect(readFileSync(join(dir, "a.txt"), "utf8")).toBe("worktree change\n")
  expect(existsSync(join(dir, "untracked.txt"))).toBeTrue()

  const after = await inspectVcs(dir)
  expect(after).toContain("Staged for checkpoint: 0")
  expect(after).toContain("Unstaged changes: 1")
  expect(after).toContain("Untracked files: 1")

  const head = git(dir, "rev-parse", "HEAD")
  await expect(checkpoint(dir, "nothing staged")).rejects.toThrow(/No staged changes/)
  expect(git(dir, "rev-parse", "HEAD")).toBe(head)

  writeProjectFile(dir, "second.txt", "two\n")
  git(dir, "add", "second.txt")
  await expect(checkpoint(dir, "   ")).rejects.toThrow(/message/i)
  expect(git(dir, "rev-parse", "HEAD")).toBe(head)
  expect(git(dir, "diff", "--cached", "--name-only").trim()).toBe("second.txt")
}, 30_000)

test.skipIf(!hasGit)("Git checkpoint works before the first commit and validates messages", async () => {
  const dir = initGitRepo()
  writeProjectFile(dir, "first.txt", "one\n")

  const unborn = await inspectVcs(dir)
  expect(unborn).toContain("Branch: main")
  expect(unborn).toContain("HEAD: none (no commits yet)")
  expect(unborn).toContain("Working tree: has changes")

  await expect(checkpoint(dir, "no staged yet")).rejects.toThrow(/No staged changes/)
  git(dir, "add", "first.txt")
  await expect(checkpoint(dir, "")).rejects.toThrow(/message/i)

  const result = await checkpoint(dir, "first checkpoint")
  expect(result).toContain("first checkpoint")
  expect(git(dir, "log", "-1", "--pretty=%s").trim()).toBe("first checkpoint")
  const inspected = await inspectVcs(dir)
  expect(inspected).toContain("Staged for checkpoint: 0")
  expect(inspected).toContain("Working tree: clean")
}, 30_000)

test.skipIf(!hasGit)("Git createBranch validates names, switches, and preserves working changes", async () => {
  const dir = makeGitRepo()
  writeProjectFile(dir, "a.txt", "dirty change\n")

  const created = await createBranch(dir, "feature/test-1")
  expect(created).toContain("feature/test-1")
  expect(git(dir, "branch", "--show-current").trim()).toBe("feature/test-1")
  expect(readFileSync(join(dir, "a.txt"), "utf8")).toBe("dirty change\n")

  const branchesBefore = git(dir, "branch", "--format=%(refname:short)")
  for (const bad of invalidBranchNames) {
    await expect(createBranch(dir, bad)).rejects.toThrow()
  }
  expect(git(dir, "branch", "--format=%(refname:short)")).toBe(branchesBefore)
  expect(git(dir, "branch", "--show-current").trim()).toBe("feature/test-1")

  await expect(createBranch(dir, "feature/test-1")).rejects.toThrow(/exists/i)
  await expect(createBranch(dir, "main")).rejects.toThrow(/exists/i)
  expect(git(dir, "branch", "--show-current").trim()).toBe("feature/test-1")
}, 30_000)

test.skipIf(!hasGit)("Git recoveryGuide includes history and manual steps without changing state", async () => {
  const dir = makeGitRepo()
  writeProjectFile(dir, "a.txt", "two\n")
  git(dir, "add", "a.txt")
  git(dir, "commit", "-m", "second checkpoint")
  writeProjectFile(dir, "draft.txt", "draft\n")

  const head = git(dir, "rev-parse", "HEAD")
  const status = git(dir, "status", "--porcelain=v1")
  const guide = await recoveryGuide(dir)

  expect(guide).toContain("Recovery guide: Git")
  expect(guide).toContain("Manual recovery steps")
  expect(guide).toContain("git log")
  expect(guide).toContain("git status")
  expect(guide).toContain(": second checkpoint")
  expect(guide).toContain(": initial")
  expect(guide.indexOf(": second checkpoint")).toBeLessThan(guide.indexOf(": initial"))

  expect(git(dir, "rev-parse", "HEAD")).toBe(head)
  expect(git(dir, "status", "--porcelain=v1")).toBe(status)
}, 30_000)

test.skipIf(!hasGit)("detects parent repositories and rejects missing or non-repository folders", async () => {
  const dir = makeGitRepo()
  mkdirSync(join(dir, "nested", "deeper"), { recursive: true })
  const nested = await inspectVcs(join(dir, "nested", "deeper"))
  expect(nested).toContain("Branch: main")
  expect(nested).toContain(`Repository root: ${dir}`)

  const empty = tempDir("forgepilot-vcs-empty-")
  const missing = join(empty, "does-not-exist")
  await expect(inspectVcs(empty)).rejects.toThrow(/No Git or Epic Lore repository/)
  await expect(inspectVcs(missing)).rejects.toThrow(/does not exist/)
  await expect(checkpoint(empty, "msg")).rejects.toThrow(/No Git or Epic Lore repository/)
  await expect(createBranch(empty, "feature/x")).rejects.toThrow(/No Git or Epic Lore repository/)
  await expect(recoveryGuide(empty)).rejects.toThrow(/No Git or Epic Lore repository/)
}, 30_000)

test.skipIf(!hasLore)("Lore inspect reports changes and checkpoint commits only staged files", async () => {
  const dir = makeLoreRepo()
  writeProjectFile(dir, "a.txt", "changed\n")
  writeProjectFile(dir, "untracked.txt", "untracked\n")
  writeProjectFile(dir, "staged.txt", "staged\n")
  lore(dir, "stage", "staged.txt", "--offline", "--non-interactive")

  const inspected = await inspectVcs(dir)
  expect(inspected).toContain("Epic Lore (lore)")
  expect(inspected).toContain("Branch: main")
  expect(inspected).toContain("Staged for checkpoint: 1")
  expect(inspected).toContain("Unstaged changes: 1")
  expect(inspected).toContain("Untracked files: 1")

  const result = await checkpoint(dir, "lore checkpoint staged only")
  expect(result).toContain("main")
  expect(result).toContain("lore checkpoint staged only")

  const history = lore(dir, "history", "--oneline", "--offline", "--non-interactive")
  expect(history).toContain("2 lore checkpoint staged only")
  expect(history).toContain("1 initial")

  const backup = join(tempDir("forgepilot-vcs-backup-"), "backup-staged.txt")
  lore(
    dir,
    "file",
    "write",
    "--revision",
    "2",
    "--path",
    "staged.txt",
    "--output",
    backup,
    "--offline",
    "--non-interactive",
  )
  expect(readFileSync(backup, "utf8")).toBe("staged\n")

  const after = await inspectVcs(dir)
  expect(after).toContain("Staged for checkpoint: 0")
  expect(after).toContain("Unstaged changes: 1")
  expect(after).toContain("Untracked files: 1")

  const beforeHistory = lore(dir, "history", "--oneline", "--offline", "--non-interactive")
  await expect(checkpoint(dir, "nothing staged")).rejects.toThrow(/No staged changes/)
  expect(lore(dir, "history", "--oneline", "--offline", "--non-interactive")).toBe(beforeHistory)

  writeProjectFile(dir, "second.txt", "two\n")
  lore(dir, "stage", "second.txt", "--offline", "--non-interactive")
  await expect(checkpoint(dir, "   ")).rejects.toThrow(/message/i)
  expect(lore(dir, "history", "--oneline", "--offline", "--non-interactive")).toBe(beforeHistory)

  mkdirSync(join(dir, "nested"), { recursive: true })
  const nested = await inspectVcs(join(dir, "nested"))
  expect(nested).toContain("Epic Lore (lore)")
  expect(nested).toContain(`Repository root: ${dir}`)
}, 30_000)

test.skipIf(!hasLore)("Lore createBranch validates names and switches without unsafe changes", async () => {
  const dir = makeLoreRepo()

  const created = await createBranch(dir, "feature/test-1")
  expect(created).toContain("feature/test-1")
  const branches = lore(dir, "branch", "list", "--offline", "--non-interactive")
  expect(branches).toMatch(/\* feature\/test-1/)
  expect(branches).toContain("main")
  expect(lore(dir, "status", "--offline", "--non-interactive")).toContain("On branch feature/test-1")

  const before = loreBranchNames(lore(dir, "branch", "list", "--offline", "--non-interactive"))
  expect(before).toEqual(["feature/test-1", "main"])
  for (const bad of invalidBranchNames) {
    await expect(createBranch(dir, bad)).rejects.toThrow()
  }
  expect(loreBranchNames(lore(dir, "branch", "list", "--offline", "--non-interactive"))).toEqual(before)

  await expect(createBranch(dir, "feature/test-1")).rejects.toThrow()
  await expect(createBranch(dir, "main")).rejects.toThrow()
  expect(loreBranchNames(lore(dir, "branch", "list", "--offline", "--non-interactive"))).toEqual(before)
}, 30_000)

test.skipIf(!hasLore)("Lore recoveryGuide includes history and manual steps without changing state", async () => {
  const dir = makeLoreRepo()
  writeProjectFile(dir, "a.txt", "two\n")
  lore(dir, "stage", "a.txt", "--offline", "--non-interactive")
  lore(dir, "commit", "--offline", "--non-interactive", "--", "lore second checkpoint")
  writeProjectFile(dir, "draft.txt", "draft\n")

  const historyBefore = lore(dir, "history", "--oneline", "--offline", "--non-interactive")
  const statusBefore = lore(dir, "status", "--offline", "--non-interactive")
  const guide = await recoveryGuide(dir)

  expect(guide).toContain("Recovery guide: Epic Lore")
  expect(guide).toContain("Manual recovery steps")
  expect(guide).toContain("lore status")
  expect(guide).toContain("lore history")
  expect(guide).toContain("lore file write")
  expect(guide).toContain("- 2 lore second checkpoint")
  expect(guide).toContain("- 1 initial")
  expect(guide.indexOf("- 2 lore second checkpoint")).toBeLessThan(guide.indexOf("- 1 initial"))

  expect(lore(dir, "history", "--oneline", "--offline", "--non-interactive")).toBe(historyBefore)
  expect(lore(dir, "status", "--offline", "--non-interactive")).toBe(statusBefore)
}, 30_000)
