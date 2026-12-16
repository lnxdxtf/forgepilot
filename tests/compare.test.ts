import { afterEach, describe, expect, test } from "bun:test"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import {
  STRATEGIES,
  compareExperiments,
  compareResults,
  formatReport,
  parseResults,
  type ComparisonReport,
  type ExperimentRecord,
} from "../src/compare"

const BASE = {
  scenario: "alpha",
  strategy: "astra",
  passed: true,
  seconds: 10,
  inputTokens: 1000,
  outputTokens: 500,
  quality: 8,
}

function raw(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return { ...BASE, ...overrides }
}

function without(field: string): Record<string, unknown> {
  const copy: Record<string, unknown> = { ...BASE }
  delete copy[field]
  return copy
}

function jsonl(...records: unknown[]): string {
  return records.map(record => JSON.stringify(record)).join("\n") + "\n"
}

function make(overrides: Partial<ExperimentRecord> = {}): ExperimentRecord {
  return {
    scenario: "compile-fix",
    strategy: "astra",
    passed: true,
    seconds: 10,
    inputTokens: 1000,
    outputTokens: 500,
    quality: 8,
    ...overrides,
  }
}

test("Muse is optional across the file but required in each scenario once included", () => {
  const rows = STRATEGIES.map(strategy => make({ strategy }))
  const report = compareExperiments(rows)
  expect(report.strategies.muse?.runs).toBe(1)
  expect(formatReport(report)).toContain("hybrid, muse")
  expect(() => compareExperiments([...rows, ...rows.slice(0, 3).map(r => ({ ...r, scenario: "other" }))]))
    .toThrow("missing strategy muse")
})

// Two scenarios with intentionally unordered lines: 2 runs per strategy in
// compile-fix and 1 run per strategy in shader-warning. Only hybrid omits cost.
const SAMPLE_RECORDS: ExperimentRecord[] = [
  make({ scenario: "shader-warning", strategy: "hybrid", seconds: 9, inputTokens: 300, outputTokens: 100, quality: 9 }),
  make({ strategy: "deepseek", seconds: 15, inputTokens: 600, outputTokens: 500, costUsd: 0.375, quality: 9 }),
  make({ seconds: 10, inputTokens: 1000, outputTokens: 500, costUsd: 0.25, quality: 8 }),
  make({ scenario: "shader-warning", strategy: "astra", seconds: 4, inputTokens: 100, outputTokens: 50, costUsd: 0.5, quality: 8 }),
  make({ strategy: "hybrid", seconds: 8, inputTokens: 1200, outputTokens: 400, quality: 9 }),
  make({ seconds: 20, inputTokens: 2000, outputTokens: 700, costUsd: 0.75, quality: 6, passed: false }),
  make({ scenario: "shader-warning", strategy: "deepseek", seconds: 7, inputTokens: 200, outputTokens: 60, costUsd: 0.25, quality: 5, passed: false }),
  make({ strategy: "deepseek", seconds: 5, inputTokens: 800, outputTokens: 300, costUsd: 0.125, quality: 7 }),
  make({ strategy: "hybrid", seconds: 12, inputTokens: 1000, outputTokens: 300, quality: 10 }),
]
const SAMPLE = jsonl(...SAMPLE_RECORDS)

const EXPECTED_SAMPLE_REPORT = `ForgePilot experiment comparison
Records: 9 | Scenarios: 2 | Strategies: astra, deepseek, hybrid

Per scenario

Scenario: compile-fix (2 runs per strategy)
strategy  runs  passed  pass rate  mean s  median s  mean quality  mean input tok  mean output tok  cost USD (mean / total)
--------  ----  ------  ---------  ------  --------  ------------  --------------  ---------------  -----------------------
astra     2     1       50.0%      15.00   15.00     7.00          1500.0          600.0            0.50 / 1.00
deepseek  2     2       100.0%     10.00   10.00     8.00          700.0           400.0            0.25 / 0.50
hybrid    2     2       100.0%     10.00   10.00     9.50          1100.0          350.0            n/a

Scenario: shader-warning (1 run per strategy)
strategy  runs  passed  pass rate  mean s  median s  mean quality  mean input tok  mean output tok  cost USD (mean / total)
--------  ----  ------  ---------  ------  --------  ------------  --------------  ---------------  -----------------------
astra     1     1       100.0%     4.00    4.00      8.00          100.0           50.0             0.50 / 0.50
deepseek  1     0       0.0%       7.00    7.00      5.00          200.0           60.0             0.25 / 0.25
hybrid    1     1       100.0%     9.00    9.00      9.00          300.0           100.0            n/a

Overall by strategy (all scenarios pooled)
strategy  scenarios  runs  passed  pass rate  mean s  median s  mean quality  mean input tok  mean output tok  cost USD (mean / total)
--------  ---------  ----  ------  ---------  ------  --------  ------------  --------------  ---------------  -----------------------
astra     2          3     2       66.7%      11.33   10.00     7.33          1033.3          416.7            0.50 / 1.50
deepseek  2          3     2       66.7%      9.00    7.00      7.00          533.3           286.7            0.25 / 0.75
hybrid    2          3     3       100.0%     9.67    9.00      9.33          833.3           266.7            n/a

Cost USD is only aggregated when every run in a group reports costUsd; "n/a" is never estimated from token counts.`

describe("aggregation", () => {
  test("aggregates equivalent runs per scenario and strategy, sorted by scenario", () => {
    const report = compareResults(SAMPLE)

    expect(report.records).toBe(9)
    expect(report.scenarios.map(scenario => scenario.scenario)).toEqual(["compile-fix", "shader-warning"])
    expect(report.scenarios.map(scenario => scenario.runsPerStrategy)).toEqual([2, 1])

    const compile = report.scenarios[0].strategies
    expect(Object.keys(compile)).toEqual(["astra", "deepseek", "hybrid"])
    expect(compile.astra).toEqual({
      runs: 2,
      passed: 1,
      passRate: 0.5,
      seconds: { total: 30, mean: 15, median: 15, min: 10, max: 20 },
      inputTokens: { total: 3000, mean: 1500 },
      outputTokens: { total: 1200, mean: 600 },
      totalTokens: { total: 4200, mean: 2100 },
      quality: { mean: 7, median: 7, min: 6, max: 8 },
      costReported: 2,
      costUsd: { total: 1, mean: 0.5 },
    })
    expect(compile.deepseek).toEqual({
      runs: 2,
      passed: 2,
      passRate: 1,
      seconds: { total: 20, mean: 10, median: 10, min: 5, max: 15 },
      inputTokens: { total: 1400, mean: 700 },
      outputTokens: { total: 800, mean: 400 },
      totalTokens: { total: 2200, mean: 1100 },
      quality: { mean: 8, median: 8, min: 7, max: 9 },
      costReported: 2,
      costUsd: { total: 0.5, mean: 0.25 },
    })
    expect(compile.hybrid).toEqual({
      runs: 2,
      passed: 2,
      passRate: 1,
      seconds: { total: 20, mean: 10, median: 10, min: 8, max: 12 },
      inputTokens: { total: 2200, mean: 1100 },
      outputTokens: { total: 700, mean: 350 },
      totalTokens: { total: 2900, mean: 1450 },
      quality: { mean: 9.5, median: 9.5, min: 9, max: 10 },
      costReported: 0,
      costUsd: null,
    })

    const shader = report.scenarios[1].strategies
    expect(shader.astra).toEqual({
      runs: 1,
      passed: 1,
      passRate: 1,
      seconds: { total: 4, mean: 4, median: 4, min: 4, max: 4 },
      inputTokens: { total: 100, mean: 100 },
      outputTokens: { total: 50, mean: 50 },
      totalTokens: { total: 150, mean: 150 },
      quality: { mean: 8, median: 8, min: 8, max: 8 },
      costReported: 1,
      costUsd: { total: 0.5, mean: 0.5 },
    })
    expect(shader.deepseek).toMatchObject({
      runs: 1,
      passed: 0,
      passRate: 0,
      quality: { mean: 5, median: 5, min: 5, max: 5 },
      costReported: 1,
      costUsd: { total: 0.25, mean: 0.25 },
    })
    expect(shader.hybrid).toMatchObject({
      runs: 1,
      passed: 1,
      passRate: 1,
      costReported: 0,
      costUsd: null,
    })
  })

  test("pools runs per strategy across scenarios", () => {
    const report = compareResults(SAMPLE)

    expect(Object.keys(report.strategies)).toEqual(["astra", "deepseek", "hybrid"])

    const astra = report.strategies.astra
    expect(astra).toMatchObject({ strategy: "astra", scenarios: 2, runs: 3, passed: 2, costReported: 3 })
    expect(astra.passRate).toBeCloseTo(2 / 3, 12)
    expect(astra.seconds).toEqual({ total: 34, mean: 34 / 3, median: 10, min: 4, max: 20 })
    expect(astra.inputTokens.total).toBe(3100)
    expect(astra.inputTokens.mean).toBeCloseTo(3100 / 3, 12)
    expect(astra.outputTokens.total).toBe(1250)
    expect(astra.outputTokens.mean).toBeCloseTo(1250 / 3, 12)
    expect(astra.totalTokens).toEqual({ total: 4350, mean: 1450 })
    expect(astra.quality.mean).toBeCloseTo(22 / 3, 12)
    expect(astra.quality.median).toBe(8)
    expect(astra.quality.min).toBe(6)
    expect(astra.quality.max).toBe(8)
    expect(astra.costUsd).toEqual({ total: 1.5, mean: 0.5 })

    const deepseek = report.strategies.deepseek
    expect(deepseek).toMatchObject({ strategy: "deepseek", scenarios: 2, runs: 3, passed: 2, costReported: 3 })
    expect(deepseek.passRate).toBeCloseTo(2 / 3, 12)
    expect(deepseek.seconds).toEqual({ total: 27, mean: 9, median: 7, min: 5, max: 15 })
    expect(deepseek.inputTokens.total).toBe(1600)
    expect(deepseek.inputTokens.mean).toBeCloseTo(1600 / 3, 12)
    expect(deepseek.outputTokens.total).toBe(860)
    expect(deepseek.outputTokens.mean).toBeCloseTo(860 / 3, 12)
    expect(deepseek.totalTokens).toEqual({ total: 2460, mean: 820 })
    expect(deepseek.quality).toEqual({ mean: 7, median: 7, min: 5, max: 9 })
    expect(deepseek.costUsd).toEqual({ total: 0.75, mean: 0.25 })

    const hybrid = report.strategies.hybrid
    expect(hybrid).toMatchObject({ strategy: "hybrid", scenarios: 2, runs: 3, passed: 3, costReported: 0, costUsd: null })
    expect(hybrid.passRate).toBe(1)
    expect(hybrid.seconds.total).toBe(29)
    expect(hybrid.seconds.mean).toBeCloseTo(29 / 3, 12)
    expect(hybrid.seconds).toMatchObject({ median: 9, min: 8, max: 12 })
    expect(hybrid.inputTokens.total).toBe(2500)
    expect(hybrid.inputTokens.mean).toBeCloseTo(2500 / 3, 12)
    expect(hybrid.outputTokens.total).toBe(800)
    expect(hybrid.outputTokens.mean).toBeCloseTo(800 / 3, 12)
    expect(hybrid.totalTokens).toEqual({ total: 3300, mean: 1100 })
    expect(hybrid.quality.mean).toBeCloseTo(28 / 3, 12)
    expect(hybrid.quality).toMatchObject({ median: 9, min: 9, max: 10 })
  })

  test("compareExperiments matches the JSONL path for the same records", () => {
    const report = compareResults(SAMPLE)
    expect(compareExperiments(SAMPLE_RECORDS)).toEqual(report)
    expect(compareExperiments(parseResults(SAMPLE))).toEqual(report)
  })

  test("accepts boundary values, preserves zero cost as reported, and formats USD without estimating", () => {
    const report = compareResults(jsonl(
      raw({ strategy: "astra", passed: false, seconds: 0, inputTokens: 0, outputTokens: 0, costUsd: 0, quality: 0 }),
      raw({ strategy: "deepseek", seconds: 0.5, inputTokens: 10, outputTokens: 5, costUsd: 0.00125, quality: 10 }),
      raw({ strategy: "hybrid", seconds: 1, inputTokens: 2, outputTokens: 1, costUsd: 1.5, quality: 7.5 }),
    ))

    expect(report.strategies.astra).toMatchObject({ runs: 1, passed: 0, passRate: 0, costReported: 1, costUsd: { total: 0, mean: 0 } })
    expect(report.strategies.astra.seconds).toEqual({ total: 0, mean: 0, median: 0, min: 0, max: 0 })
    expect(report.strategies.astra.quality).toEqual({ mean: 0, median: 0, min: 0, max: 0 })
    expect(report.strategies.deepseek.quality.mean).toBe(10)
    expect(report.strategies.deepseek.costUsd?.mean).toBeCloseTo(0.00125, 12)
    expect(report.strategies.hybrid.quality.mean).toBe(7.5)

    const text = formatReport(report)
    expect(text).toContain("0.00 / 0.00")
    expect(text).toContain("0.00125 / 0.00125")
    expect(text).toContain("1.50 / 1.50")
    const dataRows = text.split("\n").filter(line => /^(astra|deepseek|hybrid)\s{2}/.test(line))
    expect(dataRows).toHaveLength(6)
    expect(dataRows.some(line => line.includes("n/a"))).toBeFalse()
  })
})

describe("cost completeness", () => {
  test("treats partially reported cost as unavailable instead of averaging or estimating", () => {
    const report = compareResults(jsonl(
      raw({ strategy: "astra", costUsd: 0.1 }),
      raw({ strategy: "astra" }),
      raw({ strategy: "deepseek", costUsd: 0.2 }),
      raw({ strategy: "deepseek", costUsd: 0.4 }),
      raw({ strategy: "hybrid" }),
      raw({ strategy: "hybrid" }),
    ))

    const group = report.scenarios[0].strategies
    expect(group.astra.costReported).toBe(1)
    expect(group.astra.costUsd).toBeNull()
    expect(group.deepseek.costReported).toBe(2)
    expect(group.deepseek.costUsd?.total).toBeCloseTo(0.6, 12)
    expect(group.deepseek.costUsd?.mean).toBeCloseTo(0.3, 12)
    expect(group.hybrid.costReported).toBe(0)
    expect(group.hybrid.costUsd).toBeNull()

    expect(report.strategies.astra.costReported).toBe(1)
    expect(report.strategies.astra.costUsd).toBeNull()
    expect(report.strategies.deepseek.costReported).toBe(2)
    expect(report.strategies.deepseek.costUsd?.total).toBeCloseTo(0.6, 12)
    expect(report.strategies.hybrid.costReported).toBe(0)
    expect(report.strategies.hybrid.costUsd).toBeNull()

    const text = formatReport(report)
    expect(text).toContain("n/a (1/2 reported)")
    expect(text).toContain("0.30 / 0.60")
    expect(text).not.toContain("n/a (2/2 reported)")
  })
})

describe("parsing and schema validation", () => {
  test("normalizes strategy labels and accepts BOM, CRLF, blank lines, and explicit zero cost", () => {
    const text = "\uFEFF" + [
      JSON.stringify({ ...BASE, strategy: " Astra " }),
      "",
      JSON.stringify({ ...BASE, strategy: "DeepSeek", costUsd: 0 }),
      "   ",
      JSON.stringify({ ...BASE, strategy: "HYBRID" }),
      "",
    ].join("\r\n")

    const records = parseResults(text)
    expect(records.map(record => record.strategy)).toEqual(["astra", "deepseek", "hybrid"])
    expect(records.map(record => record.scenario)).toEqual(["alpha", "alpha", "alpha"])
    expect(records[0]).toEqual({ ...BASE, strategy: "astra" })
    expect("costUsd" in records[0]).toBeFalse()
    expect(records[1].costUsd).toBe(0)

    const report = compareResults(text)
    expect(report.records).toBe(3)
    expect(report.strategies.astra.costUsd).toBeNull()
    expect(report.strategies.astra.costReported).toBe(0)
    expect(report.strategies.deepseek.costUsd).toEqual({ total: 0, mean: 0 })
    expect(report.strategies.deepseek.costReported).toBe(1)
    expect(report.strategies.hybrid.costUsd).toBeNull()
  })

  test("keeps scenario names case-sensitive", () => {
    const report = compareResults(jsonl(
      raw({ scenario: "Alpha" }),
      raw({ scenario: "Alpha", strategy: "deepseek" }),
      raw({ scenario: "Alpha", strategy: "hybrid" }),
      raw({ scenario: "alpha" }),
      raw({ scenario: "alpha", strategy: "deepseek" }),
      raw({ scenario: "alpha", strategy: "hybrid" }),
    ))
    expect(report.scenarios.map(scenario => scenario.scenario)).toEqual(["Alpha", "alpha"])
  })

  test("ignores surrounding blank lines and whitespace-only content is rejected as empty", () => {
    const report = compareResults("\n\n" + SAMPLE + "\n  \n")
    expect(report.records).toBe(9)
    for (const text of ["", "\n", "   \r\n\t\n"])
      expect(() => compareResults(text)).toThrow("No experiment results found.")
  })

  test("rejects non-object JSON lines", () => {
    for (const line of ["[]", "null", '"text"', "123", "true"])
      expect(() => compareResults(line + "\n")).toThrow("line 1: expected a JSON object.")
  })

  test("rejects malformed JSON and reports the physical line number", () => {
    expect(() => compareResults("{not json\n")).toThrow(/^line 1: invalid JSON/)
    expect(() => compareResults(jsonl(raw()) + "\n{\"scenario\":\n")).toThrow(/^line 3: invalid JSON/)
    expect(() => compareResults(jsonl(raw(), raw({ strategy: "deepseek" })) + "{oops\n")).toThrow(/^line 3: invalid JSON/)
  })

  test("rejects unknown fields", () => {
    expect(() => compareResults(jsonl(raw({ notes: "extra" })))).toThrow('line 1: unknown field "notes".')
  })

  const invalidFields: Array<[string, Record<string, unknown>, RegExp]> = [
    ["missing scenario", without("scenario"), /^line 1: "scenario"/],
    ["empty scenario", raw({ scenario: "" }), /^line 1: "scenario" must be a non-empty string/],
    ["whitespace-only scenario", raw({ scenario: "   " }), /^line 1: "scenario"/],
    ["leading-space scenario", raw({ scenario: " alpha" }), /^line 1: "scenario"/],
    ["trailing-space scenario", raw({ scenario: "alpha " }), /^line 1: "scenario"/],
    ["control-character scenario", raw({ scenario: "alpha\nbeta" }), /^line 1: "scenario"/],
    ["numeric scenario", raw({ scenario: 7 }), /^line 1: "scenario"/],
    ["missing strategy", without("strategy"), /^line 1: "strategy" must be one of astra, deepseek, hybrid, muse\.$/],
    ["unknown strategy", raw({ strategy: "gpt" }), /^line 1: "strategy" must be one of astra, deepseek, hybrid, muse\.$/],
    ["empty strategy", raw({ strategy: "" }), /^line 1: "strategy"/],
    ["numeric strategy", raw({ strategy: 1 }), /^line 1: "strategy"/],
    ["missing passed", without("passed"), /^line 1: "passed" must be a boolean\.$/],
    ["numeric passed", raw({ passed: 1 }), /^line 1: "passed" must be a boolean\.$/],
    ["string passed", raw({ passed: "true" }), /^line 1: "passed" must be a boolean\.$/],
    ["missing seconds", without("seconds"), /^line 1: "seconds" must be a finite non-negative number\.$/],
    ["negative seconds", raw({ seconds: -0.01 }), /^line 1: "seconds" must be a finite non-negative number\.$/],
    ["string seconds", raw({ seconds: "10" }), /^line 1: "seconds" must be a finite non-negative number\.$/],
    ["missing inputTokens", without("inputTokens"), /^line 1: "inputTokens" must be a non-negative integer\.$/],
    ["negative inputTokens", raw({ inputTokens: -1 }), /^line 1: "inputTokens" must be a non-negative integer\.$/],
    ["fractional inputTokens", raw({ inputTokens: 10.5 }), /^line 1: "inputTokens" must be a non-negative integer\.$/],
    ["string inputTokens", raw({ inputTokens: "1000" }), /^line 1: "inputTokens" must be a non-negative integer\.$/],
    ["missing outputTokens", without("outputTokens"), /^line 1: "outputTokens" must be a non-negative integer\.$/],
    ["negative outputTokens", raw({ outputTokens: -1 }), /^line 1: "outputTokens" must be a non-negative integer\.$/],
    ["fractional outputTokens", raw({ outputTokens: 2.5 }), /^line 1: "outputTokens" must be a non-negative integer\.$/],
    ["string outputTokens", raw({ outputTokens: "500" }), /^line 1: "outputTokens" must be a non-negative integer\.$/],
    ["negative costUsd", raw({ costUsd: -0.01 }), /^line 1: "costUsd" must be a finite non-negative number when present\.$/],
    ["null costUsd", raw({ costUsd: null }), /^line 1: "costUsd" must be a finite non-negative number when present\.$/],
    ["string costUsd", raw({ costUsd: "0.10" }), /^line 1: "costUsd" must be a finite non-negative number when present\.$/],
    ["missing quality", without("quality"), /^line 1: "quality" must be a finite number from 0 to 10\.$/],
    ["quality above 10", raw({ quality: 10.01 }), /^line 1: "quality" must be a finite number from 0 to 10\.$/],
    ["negative quality", raw({ quality: -0.01 }), /^line 1: "quality" must be a finite number from 0 to 10\.$/],
    ["string quality", raw({ quality: "8" }), /^line 1: "quality" must be a finite number from 0 to 10\.$/],
    ["null quality", raw({ quality: null }), /^line 1: "quality" must be a finite number from 0 to 10\.$/],
  ]

  for (const [name, value, message] of invalidFields)
    test(`rejects ${name}`, () => {
      expect(() => compareResults(jsonl(value))).toThrow(message)
    })

  test("reports the line number of a schema error after valid and blank lines", () => {
    const text = JSON.stringify(raw()) + "\n\n" + JSON.stringify(raw({ quality: 11 })) + "\n"
    expect(() => compareResults(text)).toThrow(/^line 3: "quality" must be a finite number from 0 to 10\.$/)
  })

  test("compareExperiments validates programmatic records and rejects non-finite numbers", () => {
    expect(() => compareExperiments([])).toThrow("No experiment results found.")
    const badPassed = [{ ...make(), passed: "true" }] as unknown as ExperimentRecord[]
    expect(() => compareExperiments(badPassed)).toThrow('record 1: "passed" must be a boolean.')
    expect(() => compareExperiments([make({ seconds: Number.NaN })])).toThrow('record 1: "seconds" must be a finite non-negative number.')
    expect(() => compareExperiments([make({ costUsd: Number.POSITIVE_INFINITY })])).toThrow('record 1: "costUsd" must be a finite non-negative number when present.')
    expect(() => compareExperiments([make({ quality: 10.5 })])).toThrow('record 1: "quality" must be a finite number from 0 to 10.')
    expect(() => compareExperiments([make({ inputTokens: -1 })])).toThrow('record 1: "inputTokens" must be a non-negative integer.')
    const badStrategy = [{ ...make(), strategy: "gpt" }] as unknown as ExperimentRecord[]
    expect(() => compareExperiments(badStrategy)).toThrow('record 1: "strategy" must be one of astra, deepseek, hybrid, muse.')
    const extraField = [{ ...make(), notes: "extra" }] as unknown as ExperimentRecord[]
    expect(() => compareExperiments(extraField)).toThrow('record 1: unknown field "notes".')
  })
})

describe("group completeness and balance", () => {
  test("rejects a scenario missing strategies", () => {
    expect(() => compareResults(jsonl(raw()))).toThrow('Incomplete scenario "alpha": missing strategies deepseek, hybrid.')
    expect(() => compareResults(jsonl(raw(), raw({ strategy: "deepseek" })))).toThrow('Incomplete scenario "alpha": missing strategy hybrid.')
    expect(() => compareResults(jsonl(raw(), raw({ strategy: "hybrid" })))).toThrow('Incomplete scenario "alpha": missing strategy deepseek.')
  })

  test("rejects unbalanced scenario run counts", () => {
    expect(() => compareResults(jsonl(raw(), raw(), raw({ strategy: "deepseek" }), raw({ strategy: "hybrid" }))))
      .toThrow('Unbalanced scenario "alpha": astra=2, deepseek=1, hybrid=1 runs.')
    expect(() => compareResults(jsonl(raw(), raw({ strategy: "deepseek" }), raw({ strategy: "hybrid" }), raw({ strategy: "hybrid" }))))
      .toThrow('Unbalanced scenario "alpha": astra=1, deepseek=1, hybrid=2 runs.')
  })

  test("checks completeness before balance and accepts balanced gaps in replicate counts across scenarios", () => {
    expect(() => compareResults(jsonl(raw(), raw(), raw({ strategy: "deepseek" }))))
      .toThrow('Incomplete scenario "alpha": missing strategy hybrid.')

    const report = compareResults(jsonl(
      raw({ scenario: "one" }),
      raw({ scenario: "one", strategy: "deepseek" }),
      raw({ scenario: "one", strategy: "hybrid" }),
      raw({ scenario: "two" }),
      raw({ scenario: "two" }),
      raw({ scenario: "two", strategy: "deepseek" }),
      raw({ scenario: "two", strategy: "deepseek" }),
      raw({ scenario: "two", strategy: "hybrid" }),
      raw({ scenario: "two", strategy: "hybrid" }),
    ))
    expect(report.scenarios.map(scenario => [scenario.scenario, scenario.runsPerStrategy])).toEqual([["one", 1], ["two", 2]])
    expect(report.strategies.astra.runs).toBe(3)
    expect(report.strategies.deepseek.runs).toBe(3)
    expect(report.strategies.hybrid.runs).toBe(3)

    expect(() => compareResults(jsonl(
      raw({ scenario: "one" }),
      raw({ scenario: "one", strategy: "deepseek" }),
      raw({ scenario: "one", strategy: "hybrid" }),
      raw({ scenario: "two" }),
      raw({ scenario: "two", strategy: "deepseek" }),
      raw({ scenario: "two", strategy: "deepseek" }),
    ))).toThrow('Incomplete scenario "two": missing strategy hybrid.')
  })
})

describe("text report", () => {
  test("matches the documented format for the sample experiment", () => {
    const report = compareResults(SAMPLE)
    expect(formatReport(report)).toBe(EXPECTED_SAMPLE_REPORT)
    expect(formatReport(compareExperiments(SAMPLE_RECORDS))).toBe(EXPECTED_SAMPLE_REPORT)
  })
})

describe("CLI", () => {
  const repoRoot = join(import.meta.dir, "..")
  const cli = join(repoRoot, "src", "compare.ts")
  const dirs: string[] = []

  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true, maxRetries: 3 })
  })

  function tempFile(name: string, content: string): string {
    const dir = mkdtempSync(join(tmpdir(), "forgepilot-compare-"))
    dirs.push(dir)
    const file = join(dir, name)
    writeFileSync(file, content)
    return file
  }

  function runCli(args: string[]) {
    return Bun.spawnSync([process.execPath, cli, ...args], { cwd: repoRoot, stdout: "pipe", stderr: "pipe" })
  }

  const normalize = (text: string) => text.replace(/\r\n/g, "\n").trimEnd()

  test("prints the text report for a valid JSONL file", () => {
    const file = tempFile("results.jsonl", SAMPLE)
    const result = runCli([file])
    expect(result.exitCode).toBe(0)
    expect(result.stderr.toString()).toBe("")
    expect(normalize(result.stdout.toString())).toBe(EXPECTED_SAMPLE_REPORT)
  })

  test("prints the same report as JSON with --json", () => {
    const file = tempFile("results.jsonl", SAMPLE)
    const result = runCli(["--json", file])
    expect(result.exitCode).toBe(0)
    expect(result.stderr.toString()).toBe("")
    const stdout = result.stdout.toString()
    expect(stdout).toContain('\n  "records": 9')
    const parsed = JSON.parse(stdout) as ComparisonReport
    expect(parsed).toEqual(compareResults(SAMPLE))
  })

  test("prints help and usage errors with the expected exit codes", () => {
    for (const flag of ["--help", "-h"]) {
      const help = runCli([flag])
      expect(help.exitCode).toBe(0)
      expect(help.stderr.toString()).toBe("")
      expect(help.stdout.toString()).toContain("Usage: bun src/compare.ts [--json] <results.jsonl>")
      expect(help.stdout.toString()).toContain("--json")
    }

    const missing = runCli([])
    expect(missing.exitCode).toBe(1)
    expect(missing.stdout.toString()).toBe("")
    expect(missing.stderr.toString()).toContain("Error: missing input file.")
    expect(missing.stderr.toString()).toContain("Usage: bun src/compare.ts")

    const file = tempFile("results.jsonl", SAMPLE)
    const extra = runCli([file, file])
    expect(extra.exitCode).toBe(1)
    expect(extra.stdout.toString()).toBe("")
    expect(extra.stderr.toString()).toContain("Error: expected exactly one input file.")

    const unknown = runCli(["--bogus", file])
    expect(unknown.exitCode).toBe(1)
    expect(unknown.stdout.toString()).toBe("")
    expect(unknown.stderr.toString()).toContain('Error: unknown option "--bogus".')
  })

  test("reports read errors cleanly without a stack trace", () => {
    const file = tempFile("gone.jsonl", SAMPLE)
    rmSync(file)
    const result = runCli([file])
    expect(result.exitCode).toBe(1)
    expect(result.stdout.toString()).toBe("")
    expect(result.stderr.toString()).toContain(`Error: cannot read "${file}":`)
    expect(result.stderr.toString()).not.toContain("\n    at ")
  })

  test("reports invalid, incomplete, and unbalanced files with exit code 1", () => {
    const invalid = runCli([tempFile("invalid.jsonl", jsonl(raw(), raw({ quality: 11 })))])
    expect(invalid.exitCode).toBe(1)
    expect(invalid.stdout.toString()).toBe("")
    expect(invalid.stderr.toString()).toContain('Error: line 2: "quality" must be a finite number from 0 to 10.')
    expect(invalid.stderr.toString()).not.toContain("\n    at ")

    const incomplete = runCli([tempFile("incomplete.jsonl", jsonl(raw()))])
    expect(incomplete.exitCode).toBe(1)
    expect(incomplete.stdout.toString()).toBe("")
    expect(incomplete.stderr.toString()).toContain('Error: Incomplete scenario "alpha": missing strategies deepseek, hybrid.')

    const unbalanced = runCli(["--json", tempFile("unbalanced.jsonl", jsonl(raw(), raw(), raw({ strategy: "deepseek" }), raw({ strategy: "hybrid" })))])
    expect(unbalanced.exitCode).toBe(1)
    expect(unbalanced.stdout.toString()).toBe("")
    expect(unbalanced.stderr.toString()).toContain('Error: Unbalanced scenario "alpha": astra=2, deepseek=1, hybrid=1 runs.')
  })
})
