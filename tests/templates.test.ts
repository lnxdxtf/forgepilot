import { expect, test } from "bun:test"
import { templates } from "../src/templates"

type Header = {
  agent?: string
  mode?: string
  model: string
  permissions?: { action: string; resource: string; effect: string }[]
}
const files = templates()
function header(name: string) {
  const yaml = files[name].split("---\n")[1]
  return Bun.YAML.parse(yaml) as Header
}

test("commands resolve to agents with matching explicit models", () => {
  const commands = Object.keys(files).filter(path => path.startsWith("commands/"))
  expect(commands).toHaveLength(21)
  for (const path of commands) {
    const { agent, model } = header(path)
    expect(model).toBe(header(`agents/${agent}.md`).model)
    if (!/ue-(status|resume)\.md$/.test(path)) expect(files[path]).toContain("$ARGUMENTS")
  }
  expect(header("commands/ue.md").agent).toBe("director")
  expect(header("commands/ue-design.md").model).toBe("openai/gpt-6.3-astra#high")
})

test("only Astra delegates, and only director consults Astra specialists", () => {
  const agents = Object.keys(files).filter(path => path.startsWith("agents/"))
  expect(agents).toHaveLength(14)
  for (const source of agents) {
    const rules = header(source).permissions!.filter(r => r.action === "subagent")
    for (const target of [...agents, "agents/unknown.md"]) {
      const id = target.slice(7, -3)
      const allowed = rules.filter(r => r.resource === "*" || r.resource === id).at(-1)?.effect
      const expected = files[target] && id !== "director" && header(source).model.startsWith("openai/") &&
        (source === "agents/director.md" || header(target).model.startsWith("opencode-go/"))
      expect(allowed).toBe(expected ? "allow" : "deny")
    }
  }
})

test("story commands enter a conversational, read-only Astra role", () => {
  const role = header("agents/narrative-director.md")
  expect(role.mode).toBe("all")
  expect(role.model).toBe("openai/gpt-6.3-astra#high")
  for (const action of ["edit", "shell", "subagent"])
    expect(role.permissions).toContainEqual({ action, resource: "*", effect: "deny" })
  for (const name of ["story", "story-review", "lore"])
    expect(header(`commands/ue-${name}.md`).agent).toBe("narrative-director")
})

test("native commands use Astra direction with Muse operations and DeepSeek engineering", () => {
  for (const command of ["assets", "generate", "animate", "lookdev", "match", "doctor"]) {
    expect(header(`commands/ue-${command}.md`).agent).toBe("director")
  }
  for (const role of ["asset-manager", "producer", "tester", "technician", "builder"])
    expect(header(`agents/${role}.md`).model).toBe("opencode-go/muse-ember-1.1#high")
  for (const role of ["engineer", "blueprinter", "procedural-engineer", "animation-engineer"]) {
    expect(header(`agents/${role}.md`).model).toBe("opencode-go/deepseek-v4.1-flash#high")
  }
})
