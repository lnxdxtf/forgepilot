# ForgePilot — AI Development Framework for Unreal Engine

**English** · [Português (Brasil)](README.pt-BR.md)

ForgePilot is an OpenCode V2 server plugin for Unreal projects. Start with `/ue` for implementation or `/ue-design` for creative direction. Each command selects its own model.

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
To upgrade from 0.1.0 or 0.9.x, run `/ue-update` or repeat `/unreal-init` without a profile. Both keep the current profile and refresh unmodified templates from the installed plugin. Customized files are listed and preserved. These commands do not download a new plugin.

## Working with agents

### Narrative direction

Use `/ue-story` for co-writing, `/ue-lore` for worldbuilding and continuity, or `/ue-story-review` for a critical solo and multiplayer review. All three select `narrative-director` with GPT-6.3 Astra High in the current session. Continue in conversation or use `/ue` to return to the producer.

The narrative director reads relevant project documents and approved decisions, distinguishes canon from proposals, and can interpret visual references. It works in conversation with file edits, shell and delegation disabled. Ask the producer to save a draft separately. `/ue` can also delegate a focused narrative question under the shared premium limit. `bun run smoke --story` exercises a live Astra review on a temporary fictional scenario and consumes model tokens.

### Reuse and native authoring

ForgePilot prioritizes project assets, owned Fab packs and external sources you provide. Put downloaded source files in `SourceAssets/<pack>/` and run `/ue-sync`. The local index searches paths, not mesh contents. For Fab library access, sign in inside Unreal Editor and connect Unreal MCP to the correct project.

| Command | Producer workflow |
| --- | --- |
| `/ue-doctor` | Ask the agent to check the editor connection, Fab, Python and available tools. |
| `/ue-assets Find concrete walls in my Fab library` | Search without importing. Request a specific download or import separately. |
| `/ue-generate Build a modular bench from this image` | Astra interprets the reference; DeepSeek implements native geometry and reusable Python tools. |
| `/ue-lookdev` | Develop a visual brief and material recipe. |
| `/ue-match` | Compare reference and viewport, then adjust lighting and materials. |
| `/ue-animate` | Reuse motion clips, retarget or author animation with native tools. |

These are agent workflows, not external generation services. They require no additional model provider or ComfyUI. A single view cannot determine hidden geometry or exact scale. The artist should label estimates. Guided Animation and Kimodo are optional and local only.

For multi-phase work, use `/ue` and describe the result. The producer is instructed to save an ordered plan, delegate bounded phases and update a progress snapshot after each one. Use `/ue-plan` only if you want to review the design first, then give the approved plan to `/ue`.

If OpenCode disables tools at the step limit, send `/ue-resume` in the **same session**. This starts a fresh turn and reuses the active workflow's saved plan, progress and remaining premium budget. Work since the last snapshot needs verification. Direct specialist commands do not create a producer workflow.

### Art references

Attach a PNG, JPEG, or WebP in the OpenCode composer and type `/ue Use this as the lighting reference for the plaza.` The producer gets reference IDs and asks the Astra artist to interpret the originals. For a direct discussion with Astra, attach the image to `/ue-design`. Multiple images keep their order; the total limit is 20 MiB per request.

ForgePilot saves original bytes under `.opencode/unreal/references/` using content hashes. Use `/ue-refs` to list IDs, then `/ue Use ref:0123456789ab for the lighting` with an actual ID, even in another session. A new request without attachments or IDs does not automatically select the previous reference. Visual review of the resulting scene still requires a viewport capture.

| Local command | Initial agent | Purpose |
| --- | --- | --- |
| `/ue` | producer · DeepSeek V4.1 Flash | Implementation |
| `/ue-design` | director · GPT-6.3 Astra | Creative direction |
| `/ue-status` | producer · DeepSeek V4.1 Flash | Project status |
| `/ue-resume` | producer · DeepSeek | Resume an active task in this session |
| `/ue-plan`, `/ue-audit` | architect · Astra | Architecture and inspection |
| `/ue-review` | director · Astra | Review evidence and request revisions |
| `/ue-build`, `/ue-tool` | builder, technician · DeepSeek | Integration and editor automation |
| `/ue-fix`, `/ue-optimize` | engineer · DeepSeek | Fixes and profiling |
| `/ue-test` | tester · DeepSeek | Verification |

Configure `opencode-go` and `openai`. To change a model, update both the agent and its commands. The producer can delegate to the roles above and to the designer, artist, and blueprinter. The director can also delegate implementation to the producer.

`/ue` classifies the task. Each active workflow has a limit on delegations to designer, artist, architect, and narrative-director: **simple 0, technical 1, creative 2, structural 3**. Follow-ups count too. This is a call limit, not a spending cap. Direct Astra commands and model turns within a specialist session are separate. For visual work, agents request comparable viewport captures and stop after at most three rounds or when the budget runs out. Live editor work requires a working Unreal integration.

## Local utilities

- `/ue-sync` rebuilds `.opencode/unreal/registry.json` from project file paths.
- `/ue-metrics` reports workflow statistics and cumulative session counters, including up to 100 direct children. Unpriced models may report zero cost.
- `/ue-vcs` inspects Git or Lore. `/ue-branch <name>` creates a local branch. `/ue-checkpoint <message>` commits staged changes. `/ue-recovery` shows history and manual recovery instructions.
- `.opencode/unreal/workflows/` holds task records and lessons. Keep approved decisions in `.opencode/unreal/memory/DECISIONS.md`.

## Verification

Run `bun run check` to check types and `bun test` to run tests in temporary projects. The Lore integration test is skipped if the CLI is unavailable.
With the plugin registered globally and Lore installed, `bun run smoke` exercises the OpenCode service in a temporary project.
`bun run smoke --live` also uses the configured DeepSeek provider for a producer → tester delegation. This consumes model tokens. The test uses a minimal descriptor, not a running Unreal editor.
`bun run smoke --visual` uses DeepSeek and Astra to identify colors in a generated image without naming them in the prompt.

For measured comparisons, run `bun run compare results.jsonl`. See [benchmark protocol](docs/BENCHMARK.md).
