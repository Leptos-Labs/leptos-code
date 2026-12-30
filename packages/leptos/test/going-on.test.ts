import { expect, test } from "bun:test"
import { GoingOn } from "../src/going-on.js"

const HOUR = 3600_000
const now = 1_000 * HOUR
const about = { now, booted: now - 10 * HOUR, isAlive: (pid: number) => pid === 1 }
const terminal = (pid: number, at: number, busy: string[], folder = "/a") => ({ pid, at: now - at * HOUR, folder, busy })

test("what was at work in a terminal that ended comes back, the last one first", () => {
  const terminals = { old: terminal(2, 3, ["ses_old"]), last: terminal(3, 1, ["ses_shown", "ses_other"]), open: terminal(1, 1, ["ses_open"]), other: terminal(4, 1, ["ses_b"], "/b") }
  expect(GoingOn.leftIn("/a", terminals, about)).toEqual(["ses_shown", "ses_other", "ses_old"])
  expect(GoingOn.leftIn("/c", terminals, about)).toEqual([])
})

test("a number from before the computer started again is another program", () => {
  expect(GoingOn.leftIn("/a", { one: terminal(1, 11, ["ses_a"]) }, about)).toEqual(["ses_a"])
  expect(GoingOn.leftIn("/a", { one: terminal(1, 9, ["ses_a"]) }, about)).toEqual([])
})

test("not after more than a week", () => {
  expect(GoingOn.leftIn("/a", { one: terminal(2, 8 * 24, ["ses_a"]) }, about)).toEqual([])
  expect([now - 6 * 24 * HOUR, now - 8 * 24 * HOUR, 0, undefined].map((at) => GoingOn.isTooOld(at, now))).toEqual([false, true, false, false])
})

test("a file that was spoiled does no harm", () => {
  const terminals = { a: null, b: "x", c: { pid: 2 }, d: { ...terminal(2, 1, []), busy: [1, "ses_a"] } }
  expect(GoingOn.leftIn("/a", terminals, about)).toEqual(["ses_a"])
  expect(GoingOn.ended(terminals, about).map(({ key }) => key)).toEqual(["a", "b", "c", "d"])
})
