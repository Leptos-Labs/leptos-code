import { describe, expect, test } from "bun:test"
import { Ultra } from "../src/ultra.js"

const { afterCheck, checkTasks, diffText, effortFor, note, printOf, readFindings, saysUltracode, MOST_DIFF } = Ultra

describe("the word", () => {
  test.each(["ultracode", "Ultracode: fix the parser", "fix it, ultracode.", "please use ULTRACODE for this", "(ultracode)", '"ultracode"', "a\nultracode\nb", "doe dit met ultracode!", "ultracode, please"])("is in: %s", (text) => {
    expect(saysUltracode(text)).toBe(true)
  })
  test.each(["", "ultra code", "src/ultracode.js is broken", "ultracode.js", "/ultracode", "leptos --ultracode", "ultracodes", "myultracode", "ultracode_on", "cli/ultracode/x", "ultracode/x", "ultracodé"])("isn't in: %s", (text) => {
    expect(saysUltracode(text)).toBe(false)
  })
})

test("an effort that was chosen stays", () => {
  expect([undefined, "", "default", "low", "none", "max"].map(effortFor)).toEqual(["high", "high", "high", "low", "none", "max"])
})

test("the note, and in plan mode only the looking", () => {
  expect(note(false)).toMatch(/^\[Ultracode[^]*side by side[^]*tests[^]*\]$/)
  expect(note(true)).toContain("explore")
  expect(note(true)).not.toMatch(/general subagents|tests/)
})

describe("the diff", () => {
  const files = [
    { file: "big.js", patch: "b".repeat(200_000) },
    { file: "small.js", patch: "+one\n-two" },
  ]
  test("a small file stays whole beside a big one", () => {
    const text = diffText(files)
    expect(text.length).toBeLessThanOrEqual(MOST_DIFF)
    expect(text.length).toBeGreaterThan(MOST_DIFF * 0.9)
    expect(text).toContain("=== small.js\n+one\n-two")
  })
  test("very many files", () => {
    const many = Array.from({ length: 3000 }, (_, i) => ({ file: `file-${i}.js`, patch: "x".repeat(500) }))
    expect(diffText(many).length).toBeLessThanOrEqual(MOST_DIFF)
  })
  test("its print sees every change, and nothing in nothing", () => {
    expect(printOf([])).toBe("")
    expect(printOf(files)).toBe(printOf(structuredClone(files)))
    expect(printOf(files)).not.toBe(printOf([files[0], { file: "small.js", patch: "+one\n-twO" }]))
  })
})

describe("what the two get", () => {
  const tasks = checkTasks({ asked: ["fix the date parser", "and add a test"], earlier: ["use tabs"], answer: "I fixed it.", diff: "=== small.js", found: ["a.js:1: old one"] })
  test("two questions, each with all of it", () => {
    expect(new Set(tasks.map(({ task }) => task)).size).toBe(2)
    for (const { prompt } of tasks)
      for (const part of ["fix the date parser", "and add a test", "use tabs", "I fixed it.", "=== small.js", "old one", "NOTHING FOUND"]) expect(prompt).toContain(part)
  })
  test("no empty parts", () => {
    expect(checkTasks({ asked: ["a"], diff: "b" })[0].prompt).not.toMatch(/earlier_messages|found_by|what_the_agent/)
  })
  test("a long request is cut, the newest stays", () => {
    const { prompt } = checkTasks({ asked: ["x".repeat(100_000), "the last word"], diff: "d" })[0]
    expect(prompt.length).toBeLessThan(20_000)
    expect(prompt).toContain("the last word")
  })
  test("it says so when changes by commands aren't in it", () => {
    expect(checkTasks({ asked: ["a"], diff: "b", whole: false })[0].prompt).toContain("what commands changed is not in there")
    expect(checkTasks({ asked: ["a"], diff: "b" })[0].prompt).not.toContain("what commands changed")
  })
})

describe("their lists", () => {
  test.each(["NOTHING FOUND", "**NOTHING FOUND**", "Nothing found.", "<think>- a.js:1: maybe</think>\nNOTHING FOUND", "NOTHING FOUND\n\nI looked at:\n- a.js:1 is fine", "I checked all callers.\n\nNOTHING FOUND", "- the tests pass\n- the names fit\n\nNOTHING FOUND", "", "Everything looks right to me."])("nothing in: %s", (report) => {
    expect(readFindings(report)).toEqual([])
  })
  test.each([
    ["points", "Two problems:\n\n- src/a.js:12: an empty list fails\n- src/b.js:3: the caller still passes a text\n", ["src/a.js:12: an empty list fails", "src/b.js:3: the caller still passes a text"]],
    ["numbers, with more lines", "1. src/a.js:12: fails\n   because of x\n   - with []\n   - with null\n2) src/b.js:3: wrong", ["src/a.js:12: fails\n   because of x\n   - with []\n   - with null", "src/b.js:3: wrong"]],
    ["code in a point is no point", "- a.js:1: this\n```\n- not a point\n```\n- b.js:2: that", ["a.js:1: this\n```\n- not a point\n```", "b.js:2: that"]],
    ["a heading ends a point", "## Problems\n- a.js:1: this\n\n## Summary\nAll else is fine.", ["a.js:1: this"]],
    ["a point without a place", "- there is no test for an empty list", ["there is no test for an empty list"]],
    ["a point wins from a loose nothing", "- a.js:1: this fails\n\nEdge cases:\nNOTHING FOUND", ["a.js:1: this fails"]],
    ["without a list", "In src/a.js:12 an empty list fails.\n\nThe rest is fine.", ["In src/a.js:12 an empty list fails."]],
    ["the same twice", "- a.js:1: x\n- a.js:1: x", ["a.js:1: x"]],
  ])("%s", (_, report, wanted) => {
    expect(readFindings(report)).toEqual(wanted)
  })
  test("not without end", () => {
    expect(readFindings(Array.from({ length: 90 }, (_, i) => `- a.js:${i}: ${"x".repeat(5000)}`).join("\n"))).toHaveLength(20)
  })
})

describe("what goes back", () => {
  const report = (text: string, failed = false) => ({ text, failed })
  test("one list of both", () => {
    const { found, line, note } = afterCheck([report("- a.js:1: one\n- b.js:2: two"), report("- b.js:2: two\n- c.js:3: three")])
    expect(found).toHaveLength(3)
    expect(line).toBe("Ultracode: the check found 3 things")
    for (const part of ["1. a.js:1: one", "3. c.js:3: three", "can be wrong", "run the tests", "final answer"]) expect(note).toContain(part)
  })
  test("one thing, nothing, and helpers that broke off", () => {
    expect(afterCheck([report("- a.js:1: one"), report("NOTHING FOUND")]).line).toBe("Ultracode: the check found 1 thing")
    expect(afterCheck([report("NOTHING FOUND"), report("NOTHING FOUND")])).toEqual({ found: [], line: "Ultracode: the check found nothing", note: "" })
    expect(afterCheck([report("- a.js:1: x", true), report("", true)])).toEqual({ found: [], line: "Ultracode: the check didn't get done", note: "" })
    expect(afterCheck([report("NOTHING FOUND"), report("", true)]).line).toContain("found nothing (1 of 2 helpers didn't finish)")
  })
})
