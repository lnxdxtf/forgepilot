// Pass --live to also run a small DeepSeek delegation. Default: no model prompts.
import { execFileSync } from "node:child_process"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import assert from "node:assert/strict"
import { version } from "../package.json"

function api(method: string, path: string, body?: object) {
  const args = ["api", method, `/api/${path}`]
  if (body) args.push("--data", JSON.stringify(body))
  const text = execFileSync("opencode", args, { encoding: "utf8", timeout: 120000, maxBuffer: 4 * 1024 * 1024 })
  return text.trim() ? JSON.parse(text) : undefined
}

const directory = mkdtempSync(join(tmpdir(), "forgepilot-smoke-"))
const location = `?location%5Bdirectory%5D=${encodeURIComponent(directory.replaceAll("\\", "/"))}`
const commands = () => api("get", "command" + location).data.map((item: { name: string }) => item.name)
let id: string | undefined
try {
  writeFileSync(join(directory, "Lab.uproject"), '{"FileVersion":3,"EngineAssociation":"5.9"}')
  id = api("post", "session", { title: "ForgePilot smoke test", location: { directory } }).data.id
  assert(id?.startsWith("ses_"))
  api("post", `session/${id}/command`, { name: "unreal-init", text: "laboratory" })
  const manifest = JSON.parse(readFileSync(join(directory, ".opencode/unreal/project.json"), "utf8"))
  assert.equal(manifest.version, version)
  assert.equal(manifest.profile, "laboratory")
  assert.equal(manifest.versionControl.provider, "lore")
  api("post", `session/${id}/command`, { name: "ue-sync", text: "" })
  const after = commands()
  for (const name of ["ue", "ue-design", "ue-update", "ue-sync", "ue-metrics", "ue-recovery"])
    assert(after.includes(name), `Missing /${name}: ${after}`)
  const agents = api("get", "agent" + location).data
  for (const [role, provider] of [["producer", "opencode-go"], ["director", "openai"], ["artist", "openai"], ["engineer", "opencode-go"]]) {
    const info = agents.find((agent: { id: string }) => agent.id === role)
    assert.equal(info?.model?.providerID, provider, `Wrong provider for ${role}`)
  }
  for (const name of ["ue-update", "ue-metrics", "ue-vcs"])
    api("post", `session/${id}/command`, { name, text: "" })
  if (process.argv.includes("--live")) {
    api("post", `session/${id}/command`, {
      name: "ue",
      text: "Technical smoke test. Start a technical workflow. Delegate once to tester to read Lab.uproject and report EngineAssociation. No additional agents, no editor, no edits. Verify, finish workflow with that version in the summary, and reply briefly.",
    })
    api("post", `experimental/session/${id}/wait`, {})
    const parent = api("get", `session/${id}`).data
    assert.equal(parent.agent, "producer")
    assert.equal(parent.model.id, "deepseek-v4.1-flash")
    const children = api("get", `session?parentID=${id}`).data
    const tester = children.find((child: { agent: string; parentID: string }) => child.agent === "tester" && child.parentID === id)
    assert.equal(tester?.model?.id, "deepseek-v4.1-flash")
    // Parent idleness after delegation is not completion: wait for child delivery
    // and then the parent's final integration turn.
    api("post", `experimental/session/${tester.id}/wait`, {})
    api("post", `experimental/session/${id}/wait`, {})
    const state = JSON.parse(readFileSync(join(directory, `.opencode/unreal/workflows/${id}.json`), "utf8"))
    assert.equal(state.tasks.at(-1)?.status, "completed")
    assert.match(state.tasks.at(-1).summary, /5\.9/)
    console.log("Verified DeepSeek producer → tester delegation and completed workflow.")
  }
  console.log(`OpenCode smoke test passed for ForgePilot ${version}.`)
} finally {
  if (id) api("delete", `session/${id}`)
  try {
    rmSync(directory, { recursive: true, force: true, maxRetries: 4 })
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EBUSY") throw error
    console.warn(`OpenCode still holds the temporary folder: ${directory}`)
  }
}
