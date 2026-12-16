import { expect, test } from "bun:test"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { recordReview } from "../src/visual"

test("a visual cycle accepts distinct project captures and closes on pass or third review", () => {
  const dir = mkdtempSync(join(tmpdir(), "fp-evidence-"))
  const capture = "view.png"
  const review = { capture, criterion: "Readable sign", notes: "Increase contrast", verdict: "revise" as const }
  try {
    writeFileSync(join(dir, capture), "not an image")
    expect(() => recordReview(dir, "t", review)).toThrow("header")
    for (let i = 1; i <= 3; i++) {
      writeFileSync(join(dir, capture), Buffer.from(`89504e470d0a1a0a0${i}`, "hex"))
      expect(recordReview(dir, "t", review)).toContain(`${i}/3`)
      if (i === 1) expect(() => recordReview(dir, "t", review)).toThrow("already reviewed")
    }
    expect(() => recordReview(dir, "t", review)).toThrow("closed")
    recordReview(dir, "other", { ...review, verdict: "pass" })
    expect(() => recordReview(dir, "other", review)).toThrow("closed")
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
