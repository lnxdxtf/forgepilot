import { afterEach, expect, test } from "bun:test"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { initialize } from "../src/installer"
import { findAssets, sync } from "../src/project"
import { version } from "../package.json"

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

test("upgrades managed step limits from 0.9.1 without replacing custom agent settings", () => {
  const dir = fixture()
  mkdirSync(join(dir, ".git"))
  initialize(dir)
  const manifest = join(dir, ".opencode/unreal/project.json")
  const previous = JSON.parse(readFileSync(manifest, "utf8"))
  previous.version = "0.9.1"
  const old = "---\nsteps: 24\n---\nOriginal\n"
  const key = "agents/producer.md"
  previous.managed[key] = new Bun.CryptoHasher("sha256").update(old).digest("hex")
  writeFileSync(join(dir, ".opencode", key), old)
  writeFileSync(manifest, JSON.stringify(previous))
  const custom = join(dir, ".opencode/agents/builder.md")
  writeFileSync(custom, "---\nsteps: 71\n---\nCustom\n")
  expect(initialize(dir)).toContain("agents/builder.md")
  expect(readFileSync(join(dir, ".opencode", key), "utf8")).toContain("steps: 64")
  expect(readFileSync(custom, "utf8")).toContain("steps: 71")
})

test("upgrades original 0.1 files while preserving local changes and profile", () => {
  const dir = fixture()
  mkdirSync(join(dir, ".git"))
  const config = join(dir, ".opencode")
  for (const folder of ["unreal", "commands", "agents"]) mkdirSync(join(config, folder), { recursive: true })
  const manifest = join(config, "unreal/project.json")
  writeFileSync(manifest, JSON.stringify({ framework: "forgepilot", version: "0.1.0", profile: "laboratory", custom: true }))
  const command = join(config, "commands/ue.md")
  writeFileSync(command, "---\ndescription: Run an Unreal task\nagent: producer\n---\nComplete this task: $ARGUMENTS\n")
  const custom = join(config, "agents/director.md")
  writeFileSync(custom, "Local direction")
  expect(initialize(dir)).toContain("agents/director.md")
  expect(readFileSync(command, "utf8")).toContain("model:")
  expect(readFileSync(custom, "utf8")).toBe("Local direction")
  const saved = readFileSync(manifest, "utf8")
  expect(JSON.parse(saved)).toMatchObject({ version, profile: "laboratory", custom: true })
  initialize(dir)
  expect(readFileSync(manifest, "utf8")).toBe(saved)
})

test("indexes source assets and ignores generated copies", () => {
  const dir = fixture()
  mkdirSync(join(dir, ".git"))
  initialize(dir)
  for (const path of ["Content/World.umap", "Content/BP_Test.uasset", "Plugins/X/Intermediate/X.Build.cs"]) {
    mkdirSync(join(dir, path, ".."), { recursive: true })
    writeFileSync(join(dir, path), "")
  }
  sync(dir)
  expect(JSON.parse(readFileSync(join(dir, ".opencode/unreal/registry.json"), "utf8")))
    .toEqual(["Content/BP_Test.uasset", "Content/World.umap"])
})

test("finds packs, meshes and source files across 0.9.2 upgrades without indexing caches", () => {
  const dir = fixture()
  mkdirSync(join(dir, ".git"))
  initialize(dir)
  const manifest = join(dir, ".opencode/unreal/project.json")
  const previous = JSON.parse(readFileSync(manifest, "utf8"))
  writeFileSync(manifest, JSON.stringify({ ...previous, version: "0.9.2" }))
  for (const file of ["Content/Fab/SM_Fern.uasset", "Plugins/Botany/Content/M_Fern.uasset",
    "SourceAssets/Plants/Fern.glb", "Plugins/Botany/Intermediate/Fern.glb"]) {
    mkdirSync(join(dir, file, ".."), { recursive: true })
    writeFileSync(join(dir, file), "")
  }
  initialize(dir)
  expect(findAssets(dir, "FERN")).toContain("3 indexed matches")
  expect(findAssets(dir, "fern fab")).toContain("Content/Fab/SM_Fern.uasset")
  expect(findAssets(dir, "fern glb")).toContain("1 indexed matches")
  expect(findAssets(dir, "fern glb")).not.toContain("Intermediate")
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
