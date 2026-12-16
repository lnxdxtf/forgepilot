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
  expect(header("commands/ue.md").model).toBe("opencode-go/deepseek-v4.1-flash#high")
  expect(header("commands/ue-design.md").model).toBe("openai/gpt-6.3-astra#high")
})

test("delegation graph only allows director → producer and leads → specialists", () => {
  const agents = Object.keys(files).filter(path => path.startsWith("agents/"))
  expect(agents).toHaveLength(14)
  for (const source of agents) {
    const rules = header(source).permissions!.filter(r => r.action === "subagent")
    for (const target of [...agents, "agents/unknown.md"]) {
      const id = target.slice(7, -3)
      const allowed = rules.filter(r => r.resource === "*" || r.resource === id).at(-1)?.effect
      const expected = (source === "agents/director.md" && id === "producer") ||
        (["agents/director.md", "agents/producer.md"].includes(source) && files[target] &&
          (header(target).mode === "subagent" || id === "narrative-director"))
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

test("native content commands keep the producer entry point and delegate to low-cost workers", () => {
  for (const command of ["assets", "generate", "animate", "lookdev", "match", "doctor"]) {
    expect(header(`commands/ue-${command}.md`).agent).toBe("producer")
  }
  for (const role of ["asset-manager", "procedural-engineer", "animation-engineer"]) {
    expect(header(`agents/${role}.md`).model).toBe("opencode-go/deepseek-v4.1-flash#high")
  }
})
