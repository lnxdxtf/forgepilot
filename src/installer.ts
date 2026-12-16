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
    ["producer", "opencode-go/deepseek-v4.1-flash#high", "Implementação e validação Unreal",
      "Investigue recursos existentes. Use C++ para fundações, Blueprint para composição e Python para lotes. Valide a entrega e informe o que não conseguiu testar."],
    ["director", "openai/gpt-6.3-astra#high", "Direção criativa e técnica Unreal",
      "Defina experiência, restrições e critérios observáveis. Use referências do projeto e entregue instruções curtas para implementação. Discuta escolhas criativas antes de alterá-las."],
  ]
  for (const [role, model, description, instructions] of roles) {
    seed(join(config, "agents", `${role}.md`),
      `---\ndescription: ${description}\nmode: primary\nmodel: ${model}\n---\n` +
      `Leia .opencode/unreal/project.json. No perfil laboratory, priorize portabilidade e plugins independentes. ${instructions}\n`)
  }
  for (const [name, agent, description, action] of [
    ["ue", "producer", "Executar tarefa Unreal", "Execute a tarefa: $ARGUMENTS"],
    ["ue-design", "director", "Discutir design Unreal", "Elabore o design: $ARGUMENTS"],
    ["ue-status", "producer", "Consultar estado do projeto", "Resuma o manifesto e o estado do repositório local sem editar arquivos."],
  ]) {
    seed(join(config, "commands", `${name}.md`),
      `---\ndescription: ${description}\nagent: ${agent}\n---\n${action}\n`)
  }
  return `ForgePilot ${version}: ${project} (${profile}, ${provider}). Comandos locais: /ue, /ue-design e /ue-status.`
}
