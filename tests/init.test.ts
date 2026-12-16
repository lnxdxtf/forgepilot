import { afterEach, expect, test } from "bun:test"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { initialize } from "../src/installer"

const dirs: string[] = []
function fixture() {
  const dir = mkdtempSync(join(tmpdir(), "forgepilot-"))
  dirs.push(dir)
  writeFileSync(join(dir, "Game.uproject"), '\uFEFF{"FileVersion":3,"EngineAssociation":"5.9"}')
  return dir
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true, maxRetries: 3 })
})

test("rejects ambiguous projects and invalid profiles before writing", () => {
  const dir = fixture()
  expect(() => initialize(dir, "bad")).toThrow("Uso")
  writeFileSync(join(dir, "Other.uproject"), "{}")
  expect(() => initialize(dir)).toThrow("exatamente")
  expect(existsSync(join(dir, ".lore"))).toBeFalse()
  expect(existsSync(join(dir, ".opencode"))).toBeFalse()
})

test("respects a parent Git worktree and preserves customized agents", () => {
  const dir = fixture()
  writeFileSync(join(dir, ".git"), "gitdir: example")
  const child = join(dir, "nested")
  mkdirSync(child)
  writeFileSync(join(child, "Nested.uproject"), '{"FileVersion":3}')
  expect(initialize(child, "production")).toContain("production, git")
  const agent = join(child, ".opencode/agents/producer.md")
  writeFileSync(agent, "custom")
  expect(initialize(child)).toContain("production, git")
  expect(readFileSync(agent, "utf8")).toBe("custom")
  expect(existsSync(join(child, ".lore"))).toBeFalse()
})

test.skipIf(!Bun.which("lore"))("initializes real offline Lore only once", () => {
  const dir = fixture()
  expect(initialize(dir, "laboratory")).toContain("laboratory, lore")
  const id = readFileSync(join(dir, ".lore/id"))
  writeFileSync(join(dir, ".loreignore"), "Saved/")
  expect(initialize(dir)).toContain("laboratory, lore")
  expect(readFileSync(join(dir, ".lore/id"))).toEqual(id)
  expect(readFileSync(join(dir, ".loreignore"), "utf8")).toBe("Saved/")
  expect(existsSync(join(dir, ".opencode/commands/ue.md"))).toBeTrue()
})
