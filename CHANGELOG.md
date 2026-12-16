# Changelog

## 0.10.0

- Moved `/ue`, `/ue-resume` and native content workflows to Astra direction. Muse handles operations; DeepSeek handles engineering.
- Added persistent delivery reviews, native parent wakeups, one same-session revision and one cross-worker handoff. Astra is never a fallback executor.
- Added optional Muse benchmark results, upgrade support for 0.9.4, and live acceptance and recovery tests.

## 0.9.4

- Added an Astra narrative director for co-writing, canon checks, and solo versus multiplayer critique via `/ue-story`, `/ue-lore`, and `/ue-story-review`.
- Included narrative delegations in visual reference forwarding, shared premium limits and metrics. Older workflow counters default to zero for the new role.

## 0.9.3

- Added local asset path search, including project plugins and external files under `SourceAssets/`.
- Added asset-manager, procedural-engineer and animation-engineer roles with DeepSeek routing and native authoring instructions.
- Added `/ue-assets`, `/ue-generate`, `/ue-lookdev`, `/ue-match`, `/ue-animate` and `/ue-doctor`. No additional generation provider is required.

## 0.9.2

- Raised agent step limits independently of premium delegation budgets.
- Added phase plans and persistent progress snapshots for active workflows.
- Updated producer and director instructions to delegate bounded phases and let `/ue-resume` continue interrupted tasks.

## 0.9.1

- Route original visual references from the producer to the artist or designer, with image capability checks and ordered attachments.
- Store PNG, JPEG and WebP references by content and reuse them across sessions with `/ue-refs` and `ref:<id>`.
- Support upgrades from 0.9.0 and add a live visual delegation test.

## 0.9.0

- Added eight specialists, explicit command models, delegation contracts, and per-workflow premium consultation limits.
- Added task history, reusable lessons, a project path registry, visual review evidence, and session metrics.
- Added local Git and Epic Lore inspection, branching, staged checkpoints, and recovery guidance.
- Added `/ue-update` and hash-based migration for both 0.1.0 template sets. Preserved customized files.
- Added offline experiment comparison and an optional live OpenCode delegation test.

## 0.1.0

- OpenCode V2 plugin with the `/unreal-init` command and a CLI installer.
- Unreal project detection, profiles, a project manifest, and offline Epic Lore initialization.
- Two primary agents and three project-local commands.
