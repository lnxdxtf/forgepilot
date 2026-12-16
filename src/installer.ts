import { execFileSync } from "node:child_process"
import { existsSync, readFileSync, readdirSync, realpathSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { version } from "../package.json"
import { installFiles, legacy, projectDirs, save, sync } from "./project"
import { templates } from "./templates"

function repository(root: string) {
  for (let dir = root; ; dir = dirname(dir)) {
    if (existsSync(join(dir, ".lore"))) return "lore"
    if (existsSync(join(dir, ".git"))) return "git"
    if (dirname(dir) === dir) break
  }
  try {
    execFileSync("lore", ["repository", "create", "--offline", "--non-interactive"], {
      cwd: root, timeout: 30000, stdio: "pipe",
    })
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT")
      throw new Error("Instale o CLI do Epic Lore e adicione lore ao PATH.")
    throw error
  }
  if (!existsSync(join(root, ".lore"))) throw new Error("Lore não criou .lore na raiz do projeto.")
  return "lore"
}

function seed(file: string, content: string) {
  if (!existsSync(file)) writeFileSync(file, content, { flag: "wx" })
}

export function initialize(directory: string, requested = "") {
  const root = realpathSync(directory)
  const files = readdirSync(root, { withFileTypes: true })
    .filter(entry => entry.isFile() && /\.uproject$/i.test(entry.name))
  if (files.length !== 1) throw new Error("Abra uma pasta com exatamente um arquivo .uproject.")
  const project = files[0].name
  const descriptor = JSON.parse(readFileSync(join(root, project), "utf8").replace(/^\uFEFF/, ""))
  if (!Number.isInteger(descriptor?.FileVersion)) throw new Error("Descritor .uproject inválido.")

  const config = join(root, ".opencode")
  const home = join(config, "unreal")
  const manifest = join(home, "project.json")
  const previous = existsSync(manifest) ? JSON.parse(readFileSync(manifest, "utf8")) : undefined
  if (previous !== undefined && (previous?.framework !== "forgepilot" || !["0.1.0", "0.9.0", "0.9.1", "0.9.2", "0.9.3", "0.9.4", version].includes(previous.version)))
    throw new Error("Manifesto incompatível. Verifique .opencode/unreal/project.json.")
  const profile = requested.trim() || previous?.profile || "prototype"
  if (!["prototype", "laboratory", "production"].includes(profile))
    throw new Error("Uso: /unreal-init [prototype|laboratory|production]")

  projectDirs(root)
  const provider = repository(root)
  if (provider === "lore" && existsSync(join(root, ".lore")))
    seed(join(root, ".loreignore"), "Binaries/\nIntermediate/\nSaved/\nDerivedDataCache/\n.vs/\n")
  const { managed, skipped } = installFiles(config, templates(),
    previous?.version === "0.1.0" ? legacy : previous?.managed)
  const data = {
    ...previous, framework: "forgepilot", version, profile, project,
    engine: descriptor.EngineAssociation || null,
    cpp: !!descriptor.Modules?.length || existsSync(join(root, "Source")),
    versionControl: { ...previous?.versionControl, provider },
    managed,
  }
  seed(join(home, "memory", "DECISIONS.md"), "# Project decisions\n")
  sync(root)
  if (JSON.stringify(previous) !== JSON.stringify(data))
    save(manifest, JSON.stringify(data, null, 2) + "\n")
  return `ForgePilot ${version}: ${project} (${profile}, ${provider}). ${Object.keys(managed).length} managed files.` +
    (skipped.length ? ` Preserved custom files: ${skipped.join(", ")}.` : "")
}
