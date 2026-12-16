import { expect, test } from "bun:test"
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { Plugin } from "@opencode/plugin"
import { setup } from "../src/commands"

test("activates locally after init and enforces premium limits on new and resumed calls", async () => {
  const directory = mkdtempSync(join(tmpdir(), "fp-runtime-"))
  const sessionID = "ses_test_session"
  const call = { sessionID, agent: "producer" }
  const hooks: Record<string, Function> = {}
  function registry() {
    const entries = new Map<string, { name: string; execute: Function }>()
    let apply: Function
    const reload = () => {
      entries.clear()
      apply({ add(entry: { name: string; execute: Function }) { entries.set(entry.name, entry) } })
    }
    return { entries, reload, transform(fn: Function) { apply = fn; reload() } }
  }
  const command = registry()
  const tool = registry()
  const ctx = {
    location: { directory }, command, agent: { reload() {} },
    tool: { ...tool, hook(key: string, fn: Function) { hooks[key] = fn } },
    session: { hook() {}, synthetic() {}, get() { return { parentID: sessionID, agent: "architect" } } },
  }
  try {
    mkdirSync(join(directory, ".git"))
    writeFileSync(join(directory, "Game.uproject"), '{"FileVersion":3}')
    await setup(ctx as unknown as Plugin.Context)
    expect([...command.entries.keys()]).toEqual(["unreal-init"])
    expect(tool.entries.size).toBe(0)
    await command.entries.get("unreal-init")!.execute({ sessionID, prompt: { text: "laboratory" } })
    expect(command.entries.has("ue-sync")).toBeTrue()
    const delegate = (input: object) => hooks["execute.before"]({ ...call, tool: "subagent", input })
    await expect(delegate({ agent: "architect" })).rejects.toThrow()
    await tool.entries.get("forgepilot_start")!.execute({ task: "Design a module", complexity: "technical", plan: "Architect: API; Engineer: module; Tester: compile" }, call)
    await expect(delegate({ agent: "engineer", model: "openai/gpt-6.3-astra" })).rejects.toThrow()
    await delegate({ agent: "architect" })
    await tool.entries.get("forgepilot_progress")!.execute({ snapshot: "API approved. Next: implement module." }, call)
    const resumed = await tool.entries.get("forgepilot_status")!.execute({}, call)
    expect(resumed.content).toContain("Tester: compile")
    expect(resumed.content).toContain("Next: implement module.")
    expect(resumed.content).toContain("1/1 used")
    await expect(delegate({ agent: "engineer", sessionID: "ses_child" })).rejects.toThrow()
    await delegate({ agent: "engineer" })
    await tool.entries.get("forgepilot_finish")!.execute({ summary: "Module designed", status: "completed" }, call)
    const other = await tool.entries.get("forgepilot_status")!.execute({}, { ...call, sessionID: "ses_other" })
    expect(other.content).toContain("Module designed")
    expect(other.content).toContain("No active task in this session.")
    const editor = { ...call, tool: "unreal-mcp_execute", id: "first" }
    await hooks["execute.before"](editor)
    await expect(hooks["execute.before"]({ ...editor, id: "second" })).rejects.toThrow()
    await hooks["execute.after"](editor)
    await hooks["execute.before"]({ ...editor, id: "second" })
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})
