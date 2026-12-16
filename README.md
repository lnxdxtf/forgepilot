# ForgePilot — AI Development Framework for Unreal Engine

**English** · [Português (Brasil)](README.pt-BR.md)

ForgePilot is an OpenCode V2 server plugin. Version 0.1.0 adds one global command to set up agents and commands in individual Unreal projects.

## Local installation

With Bun and OpenCode 2.5.1 installed, run `bun install --frozen-lockfile` in the cloned repository.
Add the absolute path to the clone to the `plugins` list in `~/.config/opencode/opencode.jsonc`:

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": ["C:/dev/forgepilot"]
}
```

Open a project folder containing exactly one `.uproject` file and run `/unreal-init laboratory`.
Available profiles: `prototype` (initial default), `laboratory` (focused on reuse), and `production`.
To run the same installer outside OpenCode, use the following command from the cloned repository:

```sh
bun run init-project "D:/Unreal Projects/MyGame" laboratory
```

The installer checks the project root and parent directories for `.lore` or `.git`.
If neither exists, it requires the `lore` CLI on your PATH and runs `lore repository create --offline --non-interactive`.
If the project root is a Lore repository, the installer creates `.loreignore` if missing. It never commits or pushes changes.

The `.opencode/unreal/project.json` manifest records the framework version, profile, project descriptor, engine version, C++ detection result, and version control provider.
Running the command again without a profile keeps the previous selection. Existing agent and command files take precedence.

| Local command | Initial agent | Purpose |
| --- | --- | --- |
| `/ue` | producer · DeepSeek V4.1 Flash | Implementation |
| `/ue-design` | director · GPT-6.3 Astra | Creative direction |
| `/ue-status` | producer · DeepSeek V4.1 Flash | Project status |

Configure the `opencode-go` and `openai` providers to use these models, or customize `.opencode/agents/`.
In this release, the command you choose determines which agent handles the task.

## Verification

Run `bun run check` to check types and `bun test` to run tests in temporary projects. The Lore integration test is skipped if the CLI is unavailable.
