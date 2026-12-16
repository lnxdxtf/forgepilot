/**
 * ForgePilot experiment comparison: Astra vs DeepSeek vs hybrid, optionally Muse.
 *
 * Offline Bun CLI and library for comparing real results of equivalent
 * experiments. It makes no network or LLM calls and never estimates prices:
 * cost is aggregated only from explicit `costUsd` values present in the input.
 *
 * Usage (from the repository root):
 *
 *   bun src/compare.ts <results.jsonl>          print the text report
 *   bun src/compare.ts --json <results.jsonl>   print the report as JSON
 *   bun src/compare.ts --help                   print CLI usage
 *
 * The CLI writes errors to stderr and exits with code 1 on invalid input.
 * Blank lines, CRLF line endings, and a leading UTF-8 BOM are accepted.
 *
 * Input format (UTF-8 JSONL, one JSON object per non-empty line):
 *
 *   scenario      non-empty string, case-sensitive, no leading/trailing
 *                 whitespace and no control characters
 *   strategy      "astra", "deepseek", "muse" or "hybrid" (case-insensitive, trimmed
 *                 and normalized to lowercase)
 *   passed        boolean (true or false, not 0/1)
 *   seconds       finite number >= 0
 *   inputTokens   non-negative integer
 *   outputTokens  non-negative integer
 *   costUsd       optional finite number >= 0; omit it when unknown. `null`,
 *                 strings, and negative values are rejected. A value of 0 is
 *                 valid and means the reported cost really was zero.
 *   quality       finite number from 0 to 10 inclusive (required)
 *
 * Unknown fields, missing required fields, malformed JSON, and wrong types
 * are rejected with the physical line number in the error message.
 *
 * Equivalence validation: every record is one run, and repeated
 * scenario+strategy lines are valid replicates. At least one record is
 * required. For each scenario, all three strategies must be present (an
 * incomplete scenario is rejected) and every strategy must have the same
 * number of runs (an unbalanced scenario is rejected). Different scenarios
 * may have different replicate counts.
 *
 * Aggregation:
 * - Per scenario and strategy, and pooled per strategy across all scenarios.
 * - passRate = passed / runs.
 * - seconds: total, mean, median, min, max.
 * - inputTokens, outputTokens, totalTokens: total and mean (totalTokens is
 *   inputTokens + outputTokens per run).
 * - quality: mean, median, min, max.
 * - costUsd: `{ total, mean }` only when every run in the group reports
 *   costUsd; otherwise null. costReported always counts the runs that reported
 *   costUsd. Partial costs are never extrapolated and token prices are never
 *   invented.
 * - Report objects keep raw, unrounded numbers. Scenario names are sorted in
 *   code-unit order; strategies use the order astra, deepseek, hybrid, then muse if present.
 *
 * ComparisonReport shape (also the --json output):
 *
 *   {
 *     records: number,
 *     strategies: Record<"astra" | "deepseek" | "hybrid", {
 *       strategy, scenarios, ...AggregateStats
 *     }>,
 *     scenarios: Array<{
 *       scenario, runsPerStrategy,
 *       strategies: Record<"astra" | "deepseek" | "hybrid", AggregateStats>
 *     }>
 *   }
 *
 *   AggregateStats = {
 *     runs, passed, passRate, costReported,
 *     seconds: { total, mean, median, min, max },
 *     inputTokens: { total, mean },
 *     outputTokens: { total, mean },
 *     totalTokens: { total, mean },
 *     quality: { mean, median, min, max },
 *     costUsd: { total, mean } | null
 *   }
 *
 * Text report format:
 *
 *   ForgePilot experiment comparison
 *   Records: N | Scenarios: N | Strategies: astra, deepseek, hybrid
 *
 *   Per scenario
 *
 *   Scenario: <name> (<n> run(s) per strategy)
 *   <table with one row per strategy>
 *
 *   <more scenarios separated by one blank line>
 *
 *   Overall by strategy (all scenarios pooled)
 *   <table with one row per strategy>
 *
 *   Cost USD is only aggregated when every run in a group reports costUsd; "n/a" is never estimated from token counts.
 *
 * Tables are left-aligned, columns are separated by two spaces, and each
 * header is followed by a line of dashes matching the column widths (trailing
 * spaces are trimmed). Per-scenario columns: strategy, runs, passed,
 * pass rate, mean s, median s, mean quality, mean input tok, mean output tok,
 * cost USD (mean / total). The overall table adds a scenarios column after
 * strategy. Number formatting: pass rate as a percentage with 1 decimal;
 * seconds means/medians and mean quality with 2 decimals; mean tokens with
 * 1 decimal; USD values with up to 6 decimals (at least 2). A cost cell is
 * "<mean> / <total>" when complete, "n/a" when no run reported costUsd, and
 * "n/a (<reported>/<runs> reported)" when only some runs did.
 */

import { readFileSync } from "node:fs"

const BASE = ["astra", "deepseek", "hybrid"] as const
export const STRATEGIES = [...BASE, "muse"] as const
type Results<T> = Record<typeof BASE[number], T> & { muse?: T }

function design(records: readonly ExperimentRecord[]) {
  return records.some(r => r.strategy === "muse") ? STRATEGIES : BASE
}

export type Strategy = (typeof STRATEGIES)[number]

export interface ExperimentRecord {
  scenario: string
  strategy: Strategy
  passed: boolean
  seconds: number
  inputTokens: number
  outputTokens: number
  costUsd?: number
  quality: number
}

export interface AggregateStats {
  runs: number
  passed: number
  passRate: number
  seconds: { total: number; mean: number; median: number; min: number; max: number }
  inputTokens: { total: number; mean: number }
  outputTokens: { total: number; mean: number }
  totalTokens: { total: number; mean: number }
  quality: { mean: number; median: number; min: number; max: number }
  costReported: number
  costUsd: { total: number; mean: number } | null
}

export interface ScenarioReport {
  scenario: string
  runsPerStrategy: number
  strategies: Results<AggregateStats>
}

export interface StrategySummary extends AggregateStats {
  strategy: Strategy
  scenarios: number
}

export interface ComparisonReport {
  records: number
  strategies: Results<StrategySummary>
  scenarios: ScenarioReport[]
}

const ALLOWED_FIELDS = new Set([
  "scenario", "strategy", "passed", "seconds", "inputTokens", "outputTokens", "costUsd", "quality",
])

const STAT_HEADERS = ["runs", "passed", "pass rate", "mean s", "median s", "mean quality", "mean input tok", "mean output tok", "cost USD (mean / total)"]
const SCENARIO_HEADERS = ["strategy", ...STAT_HEADERS]
const OVERALL_HEADERS = ["strategy", "scenarios", ...STAT_HEADERS]

const COST_NOTE = 'Cost USD is only aggregated when every run in a group reports costUsd; "n/a" is never estimated from token counts.'

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function normalizeStrategy(value: unknown): Strategy | null {
  if (typeof value !== "string") return null
  const normalized = value.trim().toLowerCase()
  return STRATEGIES.find(strategy => strategy === normalized) ?? null
}

function validateRecord(value: unknown, where: string): ExperimentRecord {
  if (!isObject(value)) throw new Error(`${where}: expected a JSON object.`)
  for (const key of Object.keys(value))
    if (!ALLOWED_FIELDS.has(key)) throw new Error(`${where}: unknown field "${key}".`)

  const { scenario, strategy, passed, seconds, inputTokens, outputTokens, costUsd, quality } = value

  if (typeof scenario !== "string" || scenario.trim() === "" || scenario !== scenario.trim() || /[\u0000-\u001f\u007f]/.test(scenario))
    throw new Error(`${where}: "scenario" must be a non-empty string without leading/trailing whitespace or control characters.`)

  const normalizedStrategy = normalizeStrategy(strategy)
  if (normalizedStrategy === null)
    throw new Error(`${where}: "strategy" must be one of ${STRATEGIES.join(", ")}.`)

  if (typeof passed !== "boolean")
    throw new Error(`${where}: "passed" must be a boolean.`)

  if (typeof seconds !== "number" || !Number.isFinite(seconds) || seconds < 0)
    throw new Error(`${where}: "seconds" must be a finite non-negative number.`)

  if (typeof inputTokens !== "number" || !Number.isSafeInteger(inputTokens) || inputTokens < 0)
    throw new Error(`${where}: "inputTokens" must be a non-negative integer.`)

  if (typeof outputTokens !== "number" || !Number.isSafeInteger(outputTokens) || outputTokens < 0)
    throw new Error(`${where}: "outputTokens" must be a non-negative integer.`)

  if (costUsd !== undefined && (typeof costUsd !== "number" || !Number.isFinite(costUsd) || costUsd < 0))
    throw new Error(`${where}: "costUsd" must be a finite non-negative number when present.`)

  if (typeof quality !== "number" || !Number.isFinite(quality) || quality < 0 || quality > 10)
    throw new Error(`${where}: "quality" must be a finite number from 0 to 10.`)

  return {
    scenario,
    strategy: normalizedStrategy,
    passed,
    seconds,
    inputTokens,
    outputTokens,
    ...(costUsd === undefined ? {} : { costUsd }),
    quality,
  }
}

function validateDesign(records: readonly ExperimentRecord[]): void {
  if (records.length === 0) throw new Error("No experiment results found.")

  const counts = new Map<string, Map<Strategy, number>>()
  for (const record of records) {
    let byStrategy = counts.get(record.scenario)
    if (byStrategy === undefined) counts.set(record.scenario, byStrategy = new Map())
    byStrategy.set(record.strategy, (byStrategy.get(record.strategy) ?? 0) + 1)
  }

  const included = design(records)
  for (const [scenario, byStrategy] of counts) {
    const missing = included.filter(strategy => !byStrategy.has(strategy))
    if (missing.length > 0)
      throw new Error(`Incomplete scenario "${scenario}": missing ${missing.length === 1 ? "strategy" : "strategies"} ${missing.join(", ")}.`)

    const runCounts = included.map(strategy => byStrategy.get(strategy) ?? 0)
    if (runCounts.some(count => count !== runCounts[0]))
      throw new Error(`Unbalanced scenario "${scenario}": ${included.map((strategy, index) => `${strategy}=${runCounts[index]}`).join(", ")} runs.`)
  }
}

function sum(values: readonly number[]): number {
  let total = 0
  for (const value of values) total += value
  return total
}

function mean(values: readonly number[]): number {
  return sum(values) / values.length
}

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
}

function aggregate(records: readonly ExperimentRecord[]): AggregateStats {
  if (records.length === 0) throw new Error("Cannot aggregate an empty group.")
  const runs = records.length
  const passed = records.filter(record => record.passed).length
  const seconds = records.map(record => record.seconds)
  const input = records.map(record => record.inputTokens)
  const output = records.map(record => record.outputTokens)
  const totalTokens = records.map(record => record.inputTokens + record.outputTokens)
  const quality = records.map(record => record.quality)
  const costs: number[] = []
  for (const record of records)
    if (record.costUsd !== undefined) costs.push(record.costUsd)
  const costTotal = costs.length === runs ? sum(costs) : null

  return {
    runs,
    passed,
    passRate: passed / runs,
    seconds: {
      total: sum(seconds),
      mean: mean(seconds),
      median: median(seconds),
      min: Math.min(...seconds),
      max: Math.max(...seconds),
    },
    inputTokens: { total: sum(input), mean: mean(input) },
    outputTokens: { total: sum(output), mean: mean(output) },
    totalTokens: { total: sum(totalTokens), mean: mean(totalTokens) },
    quality: {
      mean: mean(quality),
      median: median(quality),
      min: Math.min(...quality),
      max: Math.max(...quality),
    },
    costReported: costs.length,
    costUsd: costTotal === null ? null : { total: costTotal, mean: costTotal / runs },
  }
}

function buildReport(records: readonly ExperimentRecord[]): ComparisonReport {
  const included = design(records)
  const scenarioNames = [...new Set(records.map(record => record.scenario))]
  scenarioNames.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))

  const scenarios: ScenarioReport[] = []
  for (const scenario of scenarioNames) {
    const scenarioRecords = records.filter(record => record.scenario === scenario)
    const strategies = {} as Record<Strategy, AggregateStats>
    for (const strategy of included)
      strategies[strategy] = aggregate(scenarioRecords.filter(record => record.strategy === strategy))
    scenarios.push({ scenario, runsPerStrategy: strategies.astra.runs, strategies })
  }

  const strategies = {} as Record<Strategy, StrategySummary>
  for (const strategy of included) {
    const summary: StrategySummary = {
      strategy,
      scenarios: scenarioNames.length,
      ...aggregate(records.filter(record => record.strategy === strategy)),
    }
    strategies[strategy] = summary
  }

  return { records: records.length, strategies, scenarios }
}

/**
 * Parses and fully validates a JSONL experiment file, including group
 * completeness and balance. Returns normalized records (lowercase strategies).
 */
export function parseResults(jsonl: string): ExperimentRecord[] {
  const records: ExperimentRecord[] = []
  const lines = jsonl.replace(/^\uFEFF/, "").split(/\r?\n/)
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index]
    if (line.trim() === "") continue
    const where = `line ${index + 1}`
    let parsed: unknown
    try {
      parsed = JSON.parse(line)
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error)
      throw new Error(`${where}: invalid JSON (${detail}).`)
    }
    records.push(validateRecord(parsed, where))
  }
  validateDesign(records)
  return records
}

/**
 * Validates programmatically supplied records (including group completeness
 * and balance) and returns the comparison report.
 */
export function compareExperiments(records: readonly ExperimentRecord[]): ComparisonReport {
  const validated = records.map((record, index) => validateRecord(record, `record ${index + 1}`))
  validateDesign(validated)
  return buildReport(validated)
}

/** Parses JSONL text, validates it, and returns the comparison report. */
export function compareResults(jsonl: string): ComparisonReport {
  return buildReport(parseResults(jsonl))
}

function formatPercent(value: number): string {
  return `${(value * 100).toFixed(1)}%`
}

function formatUsd(value: number): string {
  const fixed = value.toFixed(6)
  const dot = fixed.indexOf(".")
  if (dot === -1) return fixed
  const whole = fixed.slice(0, dot)
  const fraction = fixed.slice(dot + 1).replace(/0+$/, "").padEnd(2, "0")
  return `${whole}.${fraction}`
}

function formatCost(stats: AggregateStats): string {
  if (stats.costUsd !== null) return `${formatUsd(stats.costUsd.mean)} / ${formatUsd(stats.costUsd.total)}`
  if (stats.costReported === 0) return "n/a"
  return `n/a (${stats.costReported}/${stats.runs} reported)`
}

function statRow(strategy: Strategy, stats: AggregateStats): string[] {
  return [
    strategy,
    String(stats.runs),
    String(stats.passed),
    formatPercent(stats.passRate),
    stats.seconds.mean.toFixed(2),
    stats.seconds.median.toFixed(2),
    stats.quality.mean.toFixed(2),
    stats.inputTokens.mean.toFixed(1),
    stats.outputTokens.mean.toFixed(1),
    formatCost(stats),
  ]
}

function renderTable(headers: readonly string[], rows: readonly string[][]): string[] {
  const widths = headers.map((header, column) => Math.max(header.length, ...rows.map(row => row[column].length)))
  const formatRow = (cells: readonly string[]) => cells.map((cell, column) => cell.padEnd(widths[column])).join("  ").trimEnd()
  return [formatRow(headers), widths.map(width => "-".repeat(width)).join("  "), ...rows.map(formatRow)]
}

/** Renders a ComparisonReport using the fixed text format documented above. */
export function formatReport(report: ComparisonReport): string {
  const included = report.strategies.muse ? STRATEGIES : BASE
  const lines = [
    "ForgePilot experiment comparison",
    `Records: ${report.records} | Scenarios: ${report.scenarios.length} | Strategies: ${included.join(", ")}`,
    "",
    "Per scenario",
    "",
  ]

  for (const scenario of report.scenarios) {
    lines.push(`Scenario: ${scenario.scenario} (${scenario.runsPerStrategy} run${scenario.runsPerStrategy === 1 ? "" : "s"} per strategy)`)
    lines.push(...renderTable(SCENARIO_HEADERS, included.map(strategy => statRow(strategy, scenario.strategies[strategy]!))))
    lines.push("")
  }

  lines.push("Overall by strategy (all scenarios pooled)")
  lines.push(...renderTable(OVERALL_HEADERS, included.map(strategy => {
    const stats = report.strategies[strategy]!
    return [strategy, String(stats.scenarios), ...statRow(strategy, stats).slice(1)]
  })))
  lines.push("", COST_NOTE)
  return lines.join("\n")
}

function usage(): string {
  return [
    "Usage: bun src/compare.ts [--json] <results.jsonl>",
    "",
    "Compare real Astra, DeepSeek, hybrid and optional Muse experiment results from a JSONL file.",
    "",
    "Options:",
    "  --json       Print the comparison report as pretty-printed JSON",
    "  -h, --help   Show this help",
    "",
    "Each non-empty line must be a JSON object with:",
    "  scenario (string), strategy (astra | deepseek | hybrid | muse), passed (boolean),",
    "  seconds (number >= 0), inputTokens, outputTokens (integers >= 0),",
    "  costUsd (optional number >= 0), quality (number from 0 to 10).",
    "Balance all scenarios across Astra, DeepSeek, hybrid and, if present, Muse.",
    "Costs are aggregated only when every run reports costUsd; prices are never estimated.",
  ].join("\n")
}

function runCli(argv: readonly string[]): number {
  let json = false
  let help = false
  const positional: string[] = []

  for (const arg of argv) {
    if (arg === "--json") json = true
    else if (arg === "--help" || arg === "-h") help = true
    else if (arg.startsWith("-")) {
      console.error(`Error: unknown option "${arg}".\n\n${usage()}`)
      return 1
    } else positional.push(arg)
  }

  if (help) {
    console.log(usage())
    return 0
  }
  if (positional.length !== 1) {
    const problem = positional.length === 0 ? "missing input file" : "expected exactly one input file"
    console.error(`Error: ${problem}.\n\n${usage()}`)
    return 1
  }

  const file = positional[0]
  let text: string
  try {
    text = readFileSync(file, "utf8")
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error)
    console.error(`Error: cannot read "${file}": ${detail}`)
    return 1
  }

  try {
    const report = compareResults(text)
    console.log(json ? JSON.stringify(report, null, 2) : formatReport(report))
  } catch (error) {
    console.error(`Error: ${error instanceof Error ? error.message : String(error)}`)
    return 1
  }
  return 0
}

if (import.meta.main) process.exitCode = runCli(process.argv.slice(2))
