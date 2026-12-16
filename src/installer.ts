import { execFileSync } from "node:child_process"
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { version } from "../package.json"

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
  if (previous !== undefined && (previous?.framework !== "forgepilot" || previous.version !== version))
    throw new Error("Manifesto incompatível. Verifique .opencode/unreal/project.json.")
  const profile = requested.trim() || previous?.profile || "prototype"
  if (!["prototype", "laboratory", "production"].includes(profile))
    throw new Error("Uso: /unreal-init [prototype|laboratory|production]")

  const provider = repository(root)
  if (provider === "lore" && existsSync(join(root, ".lore")))
    seed(join(root, ".loreignore"), "Binaries/\nIntermediate/\nSaved/\nDerivedDataCache/\n.vs/\n")
  const data = {
    ...previous, framework: "forgepilot", version, profile, project,
    engine: descriptor.EngineAssociation || null,
    cpp: !!descriptor.Modules?.length || existsSync(join(root, "Source")),
    versionControl: { ...previous?.versionControl, provider },
  }
  for (const dir of [home, join(config, "commands"), join(config, "agents")])
    mkdirSync(dir, { recursive: true })
  if (JSON.stringify(previous) !== JSON.stringify(data))
    writeFileSync(manifest, JSON.stringify(data, null, 2) + "\n")

  const roles = [
    ["producer", "opencode-go/deepseek-v4.1-flash#high", "Unreal implementation and validation",
      "Check existing resources first. Use C++ for core systems, Blueprints for composition, and Python for batch operations. Validate the result and report anything you could not test."],
    ["director", "openai/gpt-6.3-astra#high", "Creative and technical direction for Unreal",
      "Define the intended experience, constraints, and observable acceptance criteria. Use project references and provide concise implementation instructions. Discuss changes to creative decisions before applying them."],
  ]
  for (const [role, model, description, instructions] of roles) {
    seed(join(config, "agents", `${role}.md`),
      `---\ndescription: ${description}\nmode: primary\nmodel: ${model}\n---\n` +
      `Read .opencode/unreal/project.json. For the laboratory profile, prioritize portability and standalone plugins. ${instructions}\n`)
  }
  for (const [name, agent, description, action] of [
    ["ue", "producer", "Run an Unreal task", "Complete this task: $ARGUMENTS"],
    ["ue-design", "director", "Discuss Unreal design", "Develop a design for: $ARGUMENTS"],
    ["ue-status", "producer", "Check project status", "Summarize the manifest and local repository status without editing files."],
  ]) {
    seed(join(config, "commands", `${name}.md`),
      `---\ndescription: ${description}\nagent: ${agent}\n---\n${action}\n`)
  }
  return `ForgePilot ${version}: ${project} (${profile}, ${provider}). Comandos locais: /ue, /ue-design e /ue-status.`
}
