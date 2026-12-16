# Comparing development workflows

Use the same engine, starting files, acceptance criteria, hardware, and time limit for each strategy. Run separate sessions on independent copies of the same project. Record failures as well as passes. Compare at least one portable C++ feature, one editor automation task, and one visual change.

1. **astra**: one Astra session without delegation.
2. **deepseek**: one DeepSeek session without delegation.
3. **hybrid**: use `/ue` and include Astra planning and review, revisions and worker handoffs.
4. **muse**: one Muse Ember 1.1 session without delegation. Legacy files without Muse are valid. If included, balance Muse across every scenario.

For a visual task, save the starting camera transform, lighting, and resolution. Capture each result in the same view. Grade the images without showing the grader which model produced them. Score quality from 0 to 10 using the same criteria for every run.

Save one JSON object per line in `results.jsonl`. Required fields: `scenario` (string), `strategy`, `passed` (boolean), `seconds`, `inputTokens`, `outputTokens`, and `quality`. Include `costUsd` only when the actual cost is known. Include all child sessions in totals. `/ue-metrics` reports cumulative counters, so use fresh sessions and check descendants separately.

Run `bun run compare results.jsonl` or `bun run compare --json results.jsonl`. Every scenario must include the same three or four strategies with equal run counts. Missing prices stay unknown. Compare acceptance rate and quality before drawing conclusions about savings.
