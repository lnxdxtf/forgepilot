// --live exercises DeepSeek; --visual exercises DeepSeek and Astra. Default: no model prompts.
import { execFileSync } from "node:child_process"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import assert from "node:assert/strict"
import { version } from "../package.json"
import { picture } from "./fixture"
import { listReferences } from "../src/references"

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
  for (const name of ["ue", "ue-design", "ue-update", "ue-sync", "ue-metrics", "ue-recovery", "ue-refs",
    "ue-assets", "ue-generate", "ue-match", "ue-lookdev", "ue-animate", "ue-doctor", "ue-story", "ue-lore", "ue-story-review"])
    assert(after.includes(name), `Missing /${name}: ${after}`)
  const agents = api("get", "agent" + location).data
  for (const [role, provider] of [["producer", "opencode-go"], ["director", "openai"], ["artist", "openai"], ["engineer", "opencode-go"],
    ["asset-manager", "opencode-go"], ["procedural-engineer", "opencode-go"], ["animation-engineer", "opencode-go"], ["narrative-director", "openai"]]) {
    const info = agents.find((agent: { id: string }) => agent.id === role)
    assert.equal(info?.model?.providerID, provider, `Wrong provider for ${role}`)
  }
  for (const name of ["ue-update", "ue-metrics", "ue-vcs"])
    api("post", `session/${id}/command`, { name, text: "" })
  if (process.argv.includes("--story")) {
    writeFileSync(join(directory, "Story.md"), "# Locked canon\nThe station door opens only when two different people turn keys simultaneously. No NPCs can enter this station.")
    api("post", `session/${id}/command`, {
      name: "ue-story-review",
      text: "Read Story.md. Is this finale playable solo and in two-player co-op? Give a concise English verdict, cite the source and propose one repair. Do not change canon.",
    })
    api("post", `experimental/session/${id}/wait`, {})
    const session = api("get", `session/${id}`).data
    assert.equal(session.agent, "narrative-director")
    assert.equal(session.model.id, "gpt-6.3-astra")
    const replies = api("get", `session/${id}/context`).data
      .filter((m: { type: string }) => m.type === "assistant")
      .flatMap((m: { content: unknown[] }) => m.content)
      .filter((part: { type: string }) => part.type === "text")
      .map((part: { text: string }) => part.text).join("\n")
    for (const term of [/solo/i, /co-?op/i, /Story\.md/i, /keys?/i]) assert.match(replies, term)
    console.log(replies.slice(0, 800))
  }
  const visual = process.argv.includes("--visual")
  if (visual || process.argv.includes("--live")) {
    const target = visual ? "artist" : "tester"
    api("post", `session/${id}/command`, {
      name: "ue",
      ...(visual ? { files: [{ uri: `data:image/png;base64,${picture().toString("base64")}`, name: "reference.png" }] } : {}),
      text: visual ? "Use my attached art reference. Report the colors from left to right in English. No editor or edits. Include the colors in the workflow summary. Do not guess."
        : "Technical smoke test. Start a technical workflow. Delegate once to tester to read Lab.uproject and report EngineAssociation. No additional agents, no editor, no edits. Verify, finish workflow with that version in the summary, and reply briefly.",
    })
    api("post", `experimental/session/${id}/wait`, {})
    const parent = api("get", `session/${id}`).data
    assert.equal(parent.agent, "producer")
    assert.equal(parent.model.id, "deepseek-v4.1-flash")
    const children = api("get", `session?parentID=${id}`).data
    if (visual) assert.match(listReferences(directory), /ref:[a-f0-9]{12}/)
    const child = children.find((item: { agent: string; parentID: string }) => item.agent === target && item.parentID === id)
    assert.equal(child?.model?.id, visual ? "gpt-6.3-astra" : "deepseek-v4.1-flash")
    // Parent idleness after delegation is not completion: wait for child delivery
    // and then the parent's final integration turn.
    api("post", `experimental/session/${child.id}/wait`, {})
    api("post", `experimental/session/${id}/wait`, {})
    const state = JSON.parse(readFileSync(join(directory, `.opencode/unreal/workflows/${id}.json`), "utf8"))
    assert.equal(state.tasks.at(-1)?.status, "completed", state.tasks.at(-1)?.summary)
    if (visual) {
      assert.equal(state.tasks.at(-1).calls.artist, 1)
      const messages = api("get", `session/${child.id}/context`).data
      const replies = messages.filter((m: { type: string }) => m.type === "assistant")
        .flatMap((m: { content: unknown[] }) => m.content)
        .filter((part: { type: string }) => part.type === "text")
      assert.match(JSON.stringify(replies), /blue.*yellow.*red/is)
    }
    assert.match(state.tasks.at(-1).summary, visual ? /blue.*yellow.*red/is : /5\.9/)
    console.log(`Verified DeepSeek producer → ${target} delegation and completed workflow.`)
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
