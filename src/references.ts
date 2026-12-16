import { createHash } from "node:crypto"
import { lstatSync, readFileSync, readdirSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import type { Plugin } from "@opencode/plugin"

const folder = ".opencode/unreal/references"
const maxBytes = 20 * 1024 * 1024
const marker = "[ForgePilot references]"
const digest = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex")

function image(bytes: Buffer) {
  if (bytes.length > maxBytes) throw new Error("Reference exceeds 20 MiB.")
  if (bytes.subarray(0, 8).toString("hex") === "89504e470d0a1a0a") return "png"
  if (bytes.subarray(0, 3).toString("hex") === "ffd8ff") return "jpeg"
  if (bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP") return "webp"
  throw new Error("Attach a PNG, JPEG or WebP reference.")
}

function directory(root: string) {
  let path = root
  for (const segment of folder.split("/")) {
    path = join(path, segment)
    if (!lstatSync(path).isDirectory()) throw new Error("Expected a local reference directory.")
  }
  return path
}

function archive(root: string, bytes: Buffer) {
  const name = `${digest(bytes)}.${image(bytes)}`
  const file = join(directory(root), name)
  if (!lstatSync(file, { throwIfNoEntry: false })) writeFileSync(file, bytes, { flag: "wx" })
  else load(root, name)
  return name
}

function load(root: string, name: string) {
  const path = join(directory(root), name)
  const info = lstatSync(path)
  if (!info.isFile() || info.size > maxBytes) throw new Error("Invalid reference file.")
  const bytes = readFileSync(path)
  const kind = image(bytes)
  if (`${digest(bytes)}.${kind}` !== name) throw new Error("Reference changed. Attach the original again.")
  return bytes
}

function inventory(root: string) {
  return readdirSync(directory(root), { withFileTypes: true })
    .filter(file => file.isFile() && /^[a-f0-9]{64}\.(png|jpeg|webp)$/.test(file.name))
    .map(file => file.name)
}

export function listReferences(root: string) {
  return inventory(root).map(name => `ref:${name.slice(0, 12)}  ${folder}/${name}`).join("\n") ||
    "No saved references. Attach an image to /ue or /ue-design."
}

function describe(names: string[]) {
  return [marker, ...names.map((name, i) => `${i + 1}. ref:${name.slice(0, 12)} ${folder}/${name}`)].join("\n")
}

function mentioned(root: string, text: string) {
  let files: string[] | undefined
  const names = new Set<string>()
  for (const match of text.matchAll(/\bref:([a-f0-9]{12})\b/gi)) {
    files ??= inventory(root)
    const matches = files.filter(n => n.startsWith(match[1].toLowerCase()))
    if (matches.length !== 1) throw new Error(`Unknown or ambiguous ${match[0]}. Check /ue-refs.`)
    names.add(matches[0])
  }
  return names
}

export async function registerReferences(ctx: Plugin.Context, root: string, active: () => boolean) {
  const selections = new Map<string, string[]>()
  // Resolve native attachments in the host. Media.Asset instances created by a
  // plugin can belong to a different SDK module instance than the host's.
  await ctx.session.hook("prompt", async event => {
    if (!active() || !/\bref:[a-f0-9]{12}\b/i.test(event.prompt.text)) return
    const session = await ctx.session.get({ sessionID: event.sessionID })
    if (!["artist", "designer", "director", "narrative-director"].includes(session.agent ?? "")) return
    let size = 0
    for (const name of mentioned(root, event.prompt.text)) {
      const bytes = load(root, name)
      size += bytes.length
      if (size > maxBytes) throw new Error("Choose up to 20 MiB of references per request.")
      event.prompt.files ??= []
      if (!event.prompt.files.some(file => file.name === name))
        event.prompt.files.push({ uri: `data:image/${image(bytes)};base64,${bytes.toString("base64")}`, name })
    }
  })
  // Use resolved user media, not arbitrary paths or URLs from the prompt.
  await ctx.session.hook("context", async event => {
    if (!active() || !["producer", "director", "artist", "designer", "narrative-director"].includes(event.agent)) return
    let index = event.messages.length - 1
    while (index >= 0 && event.messages[index].role !== "user") index--
    const message = event.messages[index]
    if (message?.role !== "user") return
    if (event.agent === "producer") {
      selections.delete(event.sessionID)
      for (let i = 0; i < index; i++) {
        const past = event.messages[i]
        if (past.role !== "user") continue
        const content = past.content.map(p => p.type === "media" && p.media.source.mediaType?.startsWith("image/")
          ? { type: "text" as const, text: "[Previous image omitted. Use /ue-refs for saved references.]" } : p)
        event.messages[i] = { ...past, content }
      }
    }
    const text = message.content.map(p => p.type === "text" ? p.text : "").join("\n")
    const attachments = message.content.filter(p => p.type === "media" && p.media.source.mediaType?.startsWith("image/"))
    const names = new Set<string>()
    let size = 0
    for (const part of attachments) {
      if (part.type !== "media") continue
      const source = part.media.source
      if (source.type !== "bytes" && source.type !== "base64")
        throw new Error("Attach the image directly instead of a remote link.")
      const bytes = source.type === "bytes" ? Buffer.from(source.data) : Buffer.from(source.data, "base64")
      size += bytes.length
      if (size > maxBytes) throw new Error("Attach up to 20 MiB of references per request.")
      names.add(archive(root, bytes))
    }
    const originals = new Set(names)
    for (const name of mentioned(root, text)) names.add(name)
    const selected = [...names]
    selections.delete(event.sessionID)
    if (!selected.length) return
    for (const name of selected) {
      if (!originals.has(name)) size += lstatSync(join(directory(root), name)).size
    }
    if (size > maxBytes) throw new Error("Choose up to 20 MiB of references per request.")
    const content = [...message.content]
    if (!text.includes(marker)) content.push({ type: "text", text: describe(selected) })
    if (event.agent === "producer") {
      content.push({ type: "text", text: "Delegate to artist for visual interpretation or narrative-director for story-only work. The originals will be attached automatically." })
    } else {
      const model = (await ctx.model.list()).data.find(m => m.providerID === event.model.providerID && m.id === event.model.id)
      if (!model?.capabilities.input.includes("image")) throw new Error("The selected visual agent needs an image-capable model.")
      for (const name of selected) {
        if (originals.has(name)) continue
        load(root, name)
        content.push({ type: "text", text: `Use the read tool to inspect ${folder}/${name} before answering. Report blocked if the image cannot be read.` })
      }
    }
    event.messages[index] = { ...message, content: event.agent === "producer"
      ? content.filter(p => p.type !== "media" || !p.media.source.mediaType?.startsWith("image/"))
      : content }
    if (event.agent === "producer" || event.agent === "director") selections.set(event.sessionID, selected)
  })
  return (session: string, target: string, input: { prompt?: string }) => {
    const names = selections.get(session)
    if (!names || !["artist", "designer", "producer", "narrative-director"].includes(target) || typeof input.prompt !== "string") return
    input.prompt += `\n\n${describe(names)}`
  }
}
