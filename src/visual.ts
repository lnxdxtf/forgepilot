import { createHash } from "node:crypto"
import { existsSync, mkdirSync, readFileSync, realpathSync, statSync } from "node:fs"
import { extname, isAbsolute, join, relative, resolve } from "node:path"
import { save } from "./project"

type Review = { capture: string; criterion: string; verdict: "pass" | "revise"; notes: string }
type Evidence = Review & { hash: string; time: string }

export function recordReview(root: string, session: string, input: Review) {
  const folder = join(root, ".opencode/unreal/visual")
  const file = join(folder, createHash("sha256").update(session).digest("hex") + ".json")
  const rounds: Evidence[] = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : []
  if (rounds.length >= 3 || rounds.at(-1)?.verdict === "pass") throw new Error("Visual cycle closed.")
  const capture = realpathSync(resolve(root, input.capture))
  const path = relative(realpathSync(root), capture)
  if (path.startsWith("..") || isAbsolute(path) || ![".png", ".jpg", ".jpeg"].includes(extname(path).toLowerCase()))
    throw new Error("Expected a PNG or JPEG capture inside the project.")
  const info = statSync(capture)
  if (!info.isFile() || info.size > 32 * 1024 * 1024) throw new Error("Expected an image file up to 32 MiB.")
  const image = readFileSync(capture)
  if (!["89504e470d0a1a0a", "ffd8ff"].some(prefix => image.subarray(0, 8).toString("hex").startsWith(prefix)))
    throw new Error("Invalid capture header.")
  const hash = createHash("sha256").update(image).digest("hex")
  if (rounds.some(r => r.hash === hash)) throw new Error("Capture already reviewed. Supply a new viewport capture.")
  rounds.push({ ...input, capture: path, hash, time: new Date().toISOString() })
  mkdirSync(folder, { recursive: true })
  save(file, JSON.stringify(rounds, null, 2) + "\n")
  return `Visual review ${rounds.length}/3: ${input.verdict}. ${relative(root, file)}`
}
