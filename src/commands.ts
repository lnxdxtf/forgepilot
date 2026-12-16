import { readFileSync } from "node:fs"
import { join } from "node:path"
import type { Plugin } from "@opencode/plugin"
import { version } from "../package.json"
import { initialize } from "./installer"
import { sync } from "./project"
import { listReferences } from "./references"
import { metrics, registerRuntime } from "./runtime"
import { checkpoint, createBranch, inspectVcs, recoveryGuide } from "./vcs"

export async function setup(ctx: Plugin.Context) {
  const root = ctx.location.directory
  function installed() {
    try {
      const manifest = JSON.parse(readFileSync(join(root, ".opencode/unreal/project.json"), "utf8"))
      return manifest?.framework === "forgepilot" ? manifest.version : undefined
    } catch {
      return undefined
    }
  }
  let local = installed()
  await registerRuntime(ctx, root, () => local === version)
  await ctx.command.transform(editor => {
    function add(name: string, description: string, run: (args: string, id: string) => string | Promise<string>) {
      editor.add({
        name, description,
        async execute({ sessionID, prompt }) {
          const text = await run(prompt.text.trim(), sessionID)
          await ctx.session.synthetic({ sessionID, text, description: `ForgePilot: /${name}` })
        },
      })
    }
    async function install(profile: string) {
      const result = initialize(root, profile)
      local = version
      await Promise.all([ctx.agent.reload(), ctx.command.reload(), ctx.tool.reload()])
      return result
    }
    add("unreal-init", "Initialize ForgePilot [prototype|laboratory|production]", install)
    if (!local) return
    add("ue-update", "Apply installed ForgePilot templates, preserving custom files", () => install(""))
    if (local !== version) return
    add("ue-refs", "List saved visual reference IDs and paths", () => listReferences(root))
    add("ue-sync", "Rebuild the local Unreal file registry", () => sync(root))
    add("ue-metrics", "Show workflow statistics and session usage", (_, id) => metrics(ctx, root, id))
    add("ue-vcs", "Inspect local version control", () => inspectVcs(root))
    add("ue-recovery", "Show history and manual recovery instructions", () => recoveryGuide(root))
    add("ue-checkpoint", "Commit staged changes locally: /ue-checkpoint <message>", message => checkpoint(root, message))
    add("ue-branch", "Create a local branch: /ue-branch <name>", name => createBranch(root, name))
  })
}
