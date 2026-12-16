import { createHash, randomUUID } from "node:crypto"
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"

// Original 0.1.0 files had no ownership metadata. Only replace exact matches.
export const legacy: Record<string, string> = {
  "agents/director.md": "e16db5cc1006eda2f946df20bfc18b329b3e938a4c0e819431c51359aa15ea81",
  "agents/producer.md": "e321535d1661659448e06ced5f036fe0070fe02d9ce5c260dd103ca7b1d48fd4",
  "commands/ue-design.md": "54875fa2874295d648622d3431b35f37d370c33e7c1cb089d21d597c2d0475f8",
  "commands/ue-status.md": "760b3e3dd7848f304fb11d070e151e7b4a2283d5836de9b849f1bdca9a61d87b",
  "commands/ue.md": "e9e533ae20f6a05b0fbec6571440fced8f7656c0abe808a3d9cd500ec9894be8",
}
const originalTag: Record<string, string> = {
  "agents/producer.md": "fac1d45c8ebeaa9666c36220e3612eccee874472aedb8d68812bffcf2a5ac705",
  "agents/director.md": "d5dae65aca55ee01a665d185a468043e0e8032d4218bf4d04595804881d18ed5",
  "commands/ue.md": "f12620a18eb165859b39710c3a2656c85952e7c816e9497cd4e6f9102ea37853",
  "commands/ue-design.md": "859258e1991e4e3076b2f05d4cb4fdce33e5c15889125e2241bb96672e83c747",
  "commands/ue-status.md": "459f844e257a9024ba4d5b76551d313f95eb26a62484407be16dbdc89d5b7121",
}

export function save(path: string, content: string) {
  const tmp = `${path}.${randomUUID()}.tmp`
  try {
    writeFileSync(tmp, content, { flag: "wx" })
    renameSync(tmp, path)
  } finally {
    rmSync(tmp, { force: true })
  }
}

const hash = (text: string) => createHash("sha256").update(text.replaceAll("\r\n", "\n")).digest("hex")

export function installFiles(config: string, files: Record<string, string>, previous: Record<string, string> = {}) {
  const managed: Record<string, string> = {}
  const skipped: string[] = []
  for (const [name, content] of Object.entries(files)) {
    const file = join(config, name)
    if (existsSync(file)) {
      const current = hash(readFileSync(file, "utf8"))
      if (current !== hash(content) && current !== previous[name] && !(previous === legacy && current === originalTag[name])) {
        skipped.push(name)
        continue
      }
      if (current !== hash(content)) save(file, content)
    } else writeFileSync(file, content, { flag: "wx" })
    managed[name] = hash(content)
  }
  return { managed, skipped }
}

export function projectDirs(root: string) {
  const config = join(root, ".opencode")
  const home = join(config, "unreal")
  for (const dir of [config, home, join(config, "commands"), join(config, "agents"),
    join(home, "workflows"), join(home, "memory"), join(home, "references")]) {
    if (lstatSync(dir, { throwIfNoEntry: false })?.isSymbolicLink())
      throw new Error(`Expected a local directory: ${dir}`)
    mkdirSync(dir, { recursive: true })
  }
  return home
}

export function sync(root: string) {
  const index: string[] = []
  const skip = new Set(["Binaries", "Intermediate", "Saved", "DerivedDataCache", "node_modules"])
  function visit(relative: string) {
    if (!existsSync(join(root, relative)) || lstatSync(join(root, relative)).isSymbolicLink()) return
    for (const entry of readdirSync(join(root, relative), { withFileTypes: true })) {
      if (entry.name.startsWith(".") || skip.has(entry.name)) continue
      const name = `${relative}/${entry.name}`
      if (entry.isDirectory()) visit(name)
      else if (entry.isFile() && /(\.uplugin|\.Build\.cs|\.umap|\.py|\.md|\/(BP|WBP|ABP|BPI)_[^/]+\.uasset)$/i.test(name))
        index.push(name)
    }
  }
  for (const folder of ["Plugins", "Source", "Tools", "Docs", "Content"]) visit(folder)
  const path = join(root, ".opencode/unreal/registry.json")
  const text = JSON.stringify(index.sort(), null, 2) + "\n"
  if (!existsSync(path) || readFileSync(path, "utf8") !== text) save(path, text)
  return `Indexed ${index.length} paths in .opencode/unreal/registry.json.`
}
