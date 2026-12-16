import { expect, test } from "bun:test"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { MediaPart } from "@opencode/ai/effect"
import type { Plugin } from "@opencode/plugin"
import { picture } from "../scripts/fixture"
import { listReferences, registerReferences } from "../src/references"
import { projectDirs } from "../src/project"

test("passes original pixels to visual specialists, reuses IDs across sessions and clears unrelated turns", async () => {
  const root = mkdtempSync(join(tmpdir(), "fp-refs-"))
  try {
    projectDirs(root)
    const hooks: Record<string, Function> = {}
    const model = { id: "visual", providerID: "test", capabilities: { input: ["image"] } }
    const ctx = {
      session: { hook(key: string, callback: Function) { hooks[key] = callback }, get() { return { agent: "artist" } } },
      model: { list: () => ({ data: [model] }) },
    } as unknown as Plugin.Context
    const forward = await registerReferences(ctx, root, () => true)
    const hook = hooks.context
    const media = MediaPart.make(picture(), { mediaType: "image/png" })
    function request(agent: string, sessionID: string, text: string, attach = false) {
      return { agent, sessionID, model, messages: [{ role: "user", content: [
        { type: "text", text }, ...(attach ? [media] : []),
      ] }] }
    }
    const original = request("producer", "one", "Use this.", true)
    await hook(original)
    expect(original.messages[0].content.some(p => p.type === "media")).toBeFalse()
    const ref = listReferences(root).split(" ")[0]
    expect(ref).toMatch(/^ref:[a-f0-9]{12}$/)
    const child = { prompt: "Review" }
    forward("one", "artist", child)
    expect(child.prompt).toContain(ref)
    const prompt = { text: child.prompt, files: [] as { uri: string }[] }
    await hooks.prompt({ sessionID: "child", prompt })
    expect(prompt.files[0].uri).toBe(`data:image/png;base64,${picture().toString("base64")}`)
    const unrelated = { prompt: "Build" }
    forward("one", "engineer", unrelated)
    forward("two", "artist", unrelated)
    await hook(request("producer", "one", "Another task"))
    forward("one", "artist", unrelated)
    expect(unrelated.prompt).toBe("Build")
    await hook(request("producer", "two", `Reuse ${ref}`))
    forward("two", "artist", unrelated)
    expect(unrelated.prompt).toContain(ref)
    model.capabilities.input = ["text"]
    await expect(hook(request("artist", "child", ref))).rejects.toThrow("image-capable")
    model.capabilities.input = ["image"]
    writeFileSync(join(root, listReferences(root).split("  ")[1]), "changed")
    await expect(hook(request("artist", "child", ref))).rejects.toThrow()
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
