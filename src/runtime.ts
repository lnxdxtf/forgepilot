import type { Plugin } from "@opencode/plugin"
import { Tool } from "@opencode/schema/tool"
import { start, progress, projectStatus, finish, reserve, benchmark, taskKey, PREMIUM_AGENTS } from "./workflow"
import { templates } from "./templates"
import { recordReview } from "./visual"
import { registerReferences } from "./references"
import { findAssets } from "./project"

const premium = new Set<string>(PREMIUM_AGENTS)
const leads = new Set(["producer", "director"])
const specialists = new Set(Object.keys(templates()).filter(n => n.startsWith("agents/"))
  .map(n => n.slice("agents/".length, -3)).filter(n => !leads.has(n)))

export async function registerRuntime(ctx: Plugin.Context, root: string, active: () => boolean) {
  const forward = await registerReferences(ctx, root, active)
  await ctx.tool.transform(editor => {
    if (!active()) return
    const text = { type: "string", minLength: 1 }
    const schema = (properties: Record<string, unknown>, required: string[]) =>
      ({ type: "object", properties, required, additionalProperties: false })
    editor.add({
      name: "forgepilot_find_assets",
      description: "Search local Unreal assets and source files by path. Space-separated terms must all match. Returns at most 30 paths.",
      options: { codemode: false },
      input: schema({ query: { ...text, maxLength: 160 } }, ["query"]),
      async execute(input) { return { content: findAssets(root, (input as { query: string }).query) } },
    })
    editor.add({
      name: "forgepilot_visual", description: "Record a reviewed viewport capture and decision, up to three rounds per visual task.",
      options: { codemode: false },
      input: schema({ capture: text, criterion: text, verdict: { type: "string", enum: ["pass", "revise"] }, notes: text },
        ["capture", "criterion", "verdict", "notes"]),
      async execute(input, call) {
        if (!leads.has(call.agent)) throw new Tool.Error({ message: "The lead records the visual review." })
        return { content: recordReview(root, taskKey(root, call.sessionID), input as Parameters<typeof recordReview>[2]) }
      },
    })
    editor.add({
      name: "forgepilot_start", description: "Start or resume a task and set its premium delegation budget.",
      options: { codemode: false },
      input: schema({ task: text, plan: { ...text, maxLength: 3000, description: "Ordered phases, owners and acceptance checks for multi-step work." }, complexity: { type: "string", enum: ["simple", "technical", "creative", "structural"] } }, ["task", "complexity"]),
      async execute(input, call) {
        if (!leads.has(call.agent)) throw new Tool.Error({ message: "Only producer or director can start a task." })
        const { task, complexity, plan } = input as Record<string, string>
        return { content: start(root, call.sessionID, task, complexity, plan) }
      },
    })
    editor.add({
      name: "forgepilot_progress", description: "Replace the active task's resume snapshot: verified work, pending child sessions, reference IDs, and next action. Optionally revise the phase plan.",
      options: { codemode: false },
      input: schema({ snapshot: { ...text, maxLength: 3000 }, plan: { ...text, maxLength: 3000 } }, ["snapshot"]),
      async execute(input, call) {
        if (!leads.has(call.agent)) throw new Tool.Error({ message: "Only the lead can update task progress." })
        const { snapshot, plan } = input as Record<string, string>
        return { content: progress(root, call.sessionID, snapshot, plan) }
      },
    })
    editor.add({
      name: "forgepilot_finish", description: "Close an active task and optionally record a reusable lesson.",
      options: { codemode: false },
      input: schema({ summary: text, status: { type: "string", enum: ["completed", "blocked"] }, lesson: text }, ["summary", "status"]),
      async execute(input, call) {
        if (!leads.has(call.agent)) throw new Tool.Error({ message: "Only producer or director can finish a task." })
        const args = input as Record<string, string>
        return { content: finish(root, call.sessionID, args.summary, args.status, args.lesson) }
      },
    })
    editor.add({
      name: "forgepilot_status", description: "Read task state and recent project memory.",
      input: schema({}, []), options: { codemode: false },
      async execute(_, call) { return { content: projectStatus(root, call.sessionID) } },
    })
  })

  let editorOwner: string | undefined
  await ctx.tool.hook("execute.before", async event => {
    if (!active() || (!leads.has(event.agent) && !specialists.has(event.agent))) return
    if (/^unreal[-_]mcp[._]/.test(event.tool)) {
      if (editorOwner) throw new Tool.Error({ message: "Unreal editor busy. Serialize MCP operations." })
      editorOwner = event.id
    }
    if (event.tool !== "subagent") return
    const args = event.input as { agent?: string; model?: string; sessionID?: string; prompt?: string }
    let target = args.agent
    if (args.sessionID) {
      const child = await ctx.session.get({ sessionID: args.sessionID })
      if (child.parentID !== event.sessionID || !child.agent)
        throw new Tool.Error({ message: "Resume only a direct child with a known role." })
      target = child.agent
    }
    if (!target || !leads.has(event.agent) || !(specialists.has(target) || (target === "producer" && event.agent === "director")))
      throw new Tool.Error({ message: "Use a ForgePilot specialist. Only director can delegate to producer." })
    if (args.model) throw new Tool.Error({ message: "Omit model overrides. ForgePilot roles select their configured model." })
    forward(event.sessionID, target, args)
    if (premium.has(target)) {
      try {
        reserve(root, event.sessionID, target)
      } catch (err) {
        throw new Tool.Error({ message: err instanceof Error ? err.message : String(err) })
      }
    }
  })
  await ctx.tool.hook("execute.after", async event => {
    if (editorOwner === event.id) editorOwner = undefined
  })
}

export async function metrics(ctx: Plugin.Context, root: string, sessionID: string) {
  const session = await ctx.session.get({ sessionID })
  const children = await ctx.session.list({ parentID: sessionID, limit: 100 })
  const usage = [session, ...children.data].map(({ agent, model, tokens, cost }) =>
    ({ agent, model: model?.id, tokens, reportedCost: cost }))
  return `${benchmark(root)}\nSession and up to 100 direct children (cumulative OpenCode counters; zero cost can mean unpriced):\n${JSON.stringify(usage)}`
}
