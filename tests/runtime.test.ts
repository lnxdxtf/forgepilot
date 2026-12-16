import { expect, test } from "bun:test"
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { Plugin } from "@opencode/plugin"
import { setup } from "../src/commands"

test("activates locally after init and enforces premium limits on new and resumed calls", async () => {
  const directory = mkdtempSync(join(tmpdir(), "fp-runtime-"))
  const sessionID = "ses_test_session"
  const call = { sessionID, agent: "director" }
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
    location: { directory }, command, agent: { reload() {}, list() { return { data: [
      { id: "tester", model: { providerID: "opencode-go", id: "muse-ember-1.1" } },
      { id: "engineer", model: { providerID: "opencode-go", id: "deepseek-v4.1-flash" } },
    ] } } },
    tool: { ...tool, hook(key: string, fn: Function) { hooks[key] = fn } },
    session: { hook(key: string, fn: Function) { hooks[key] = fn }, synthetic() {}, get({ sessionID: id }: {sessionID: string}) {
      return { parentID: sessionID, agent: id === "ses_child" ? "architect" : id === "ses_test" ? "tester" : "engineer",
        model: { providerID: "opencode-go", id: id === "ses_test" ? "muse-ember-1.1" : "deepseek-v4.1-flash" } }
    } },
  }
  try {
    mkdirSync(join(directory, ".git"))
    writeFileSync(join(directory, "Game.uproject"), '{"FileVersion":3}')
    await setup(ctx as unknown as Plugin.Context)
    expect([...command.entries.keys()]).toEqual(["unreal-init"])
    expect(tool.entries.size).toBe(0)
    await command.entries.get("unreal-init")!.execute({ sessionID, prompt: { text: "laboratory" } })
    expect(command.entries.has("ue-sync")).toBeTrue()
    let seq = 0
    const delegate = async (input: object, child = "ses_child") => {
      const event = { ...call, id: `call${++seq}`, tool: "subagent", input: { prompt: `Phase ${seq}`, ...input } }
      await hooks["execute.before"](event)
      await hooks["execute.after"]({ ...event, status: "completed", result: { content: `sessionID: ${child}` } })
      return event.input.prompt
    }
    const deliver = (sessionID: string) => hooks["experimental.idle"]({ sessionID, background: [] })
    const review = (sessionID: string, decision: string, agent = "director") =>
      tool.entries.get("forgepilot_review")!.execute({ sessionID, decision, notes: "Evidence: build log" }, { ...call, agent })
    await expect(delegate({ agent: "architect" })).rejects.toThrow()
    await tool.entries.get("forgepilot_start")!.execute({ task: "Design a module", complexity: "technical", plan: "Architect: API; Engineer: module; Tester: compile" }, call)
    await expect(delegate({ agent: "engineer", model: "openai/gpt-6.3-astra" })).rejects.toThrow()
    await delegate({ agent: "architect" })
    await tool.entries.get("forgepilot_progress")!.execute({ snapshot: "API approved. Next: implement module." }, call)
    const resumed = await tool.entries.get("forgepilot_status")!.execute({}, call)
    expect(resumed.content).toContain("Tester: compile")
    expect(resumed.content).toContain("Next: implement module.")
    expect(resumed.content).toContain("1/1 used")
    await expect(delegate({ agent: "artist" })).rejects.toThrow()
    await delegate({ agent: "tester" }, "ses_test")
    await expect(review("ses_test", "accept")).rejects.toThrow()
    await deliver("ses_test")
    await expect(review("ses_test", "accept", "architect")).rejects.toThrow()
    await expect(review("ses_test", "reassign")).rejects.toThrow()
    await review("ses_test", "revise")
    await expect(delegate({ sessionID: "ses_child" })).rejects.toThrow()
    await delegate({ sessionID: "ses_test" })
    await deliver("ses_test")
    await expect(review("ses_test", "revise")).rejects.toThrow()
    await review("ses_test", "reassign")
    const prompt = "[handoff:ses_test] Check log"
    await expect(delegate({ agent: "artist", prompt })).rejects.toThrow("Wrong retry")
    await expect(delegate({ agent: "tester", prompt })).rejects.toThrow("Wrong retry")
    expect(await delegate({ agent: "engineer", prompt }, "ses_final")).toContain("Evidence: build log")
    await deliver("ses_final")
    await expect(review("ses_final", "reassign")).rejects.toThrow()
    await review("ses_final", "accept")
    await expect(tool.entries.get("forgepilot_finish")!.execute({ summary: "Premature", status: "completed" }, call)).rejects.toThrow()
    await deliver("ses_child")
    await review("ses_child", "accept")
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
