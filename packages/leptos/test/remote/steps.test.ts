import { expect, test } from "bun:test"
import { join } from "node:path"
import { diffLines, isShownWhole, questionOf, stepOf, tilde } from "../../src/remote/steps.js"

const FOLDER = "/work/app"
const shell = (command: string) => ({ name: "shell", input: { command } })

test("a call reads as a verb the website knows", () => {
  const label = (name: string, input: object) => stepOf({ name, input }, FOLDER).label
  expect(label("shell", { command: "ls -la" })).toBe("run ls -la")
  expect(label("read", { path: "/work/app/src/a.ts" })).toBe(`read ${join("src", "a.ts")}`)
  expect(label("read", { path: "/etc/hosts" })).toBe("read /etc/hosts")
  expect(label("grep", { pattern: "todo" })).toBe("search todo")
  expect(label("subagent", { description: "look around", agent: "general" })).toBe("agent: look around")
  expect(label("mcp_thing", { a: 1 })).toBe('mcp_thing {"a":1}')
  expect(tilde(join("/home/me", "x"), join("/home/me"))).toBe(join("~", "x"))
  expect(tilde("/home/meer", "/home/me")).toBe("/home/meer")
})

test("a command of several lines is shown line by line", () => {
  const { label, lines } = stepOf(shell("cd a\nrm -r b"), FOLDER)
  expect(label).toBe("run cd a…")
  expect(lines.map((line) => line.text)).toEqual(["cd a", "rm -r b"])
})

test("an edit shows its changes, from the file's diff or else from the call", () => {
  const files = [{ file: "/work/app/a.ts", patch: "--- a\n+++ b\n@@ -1,2 +1,2 @@\n one\n-two\n+TWO\n", status: "modified" }]
  const kinds = (lines: readonly { text: string; kind: string }[]) => lines.map((line) => `${line.kind}|${line.text}`)
  expect(kinds(stepOf({ name: "edit", input: { path: "a.ts" }, metadata: { files } }, FOLDER).lines)).toEqual(["dim|@@ -1,2 +1,2 @@", "| one", "del|-two", "add|+TWO"])
  expect(kinds(stepOf({ name: "edit", input: { path: "a.ts", oldString: "two", newString: "TWO" } }, FOLDER).lines)).toEqual(["del|-two", "add|+TWO"])
  // (a removed line that looks like a file header)
  expect(kinds(diffLines("--- a\n+++ b\n@@ -1 +0,0 @@\n--- old\n"))).toEqual(["dim|@@ -1 +0,0 @@", "del|--- old"])
})

test("a question says all it says yes to", () => {
  const ask = questionOf({ action: "shell", resources: ["git push"], save: ["git push *"] }, shell("git push"), FOLDER)
  expect(ask).toMatchObject({ label: "run git push", isWhole: true, offersAlways: true, always: "git push * (in this project)" })
  const edit = { file: "/work/app/a.ts", patch: "@@ -1 +1 @@\n-a\n+b\n", status: "modified" }
  expect(questionOf({ action: "edit", resources: ["a.ts"], save: ["*"], metadata: { files: [edit] } }, undefined, FOLDER)).toMatchObject({ label: "edit a.ts", isWhole: true, always: "every edit, in this project" })
})

test("what a hook made of a command is shown too", () => {
  const { lines } = questionOf({ action: "shell", resources: ["rm -rf build"] }, shell("ls"), FOLDER)
  expect(lines.map((line) => line.text)).toEqual(["asks for:", "rm -rf build"])
})

test("what isn't shown in full counts as cut", () => {
  const isWhole = (command: string) => questionOf({ action: "shell", resources: [command] }, shell(command), FOLDER).isWhole
  expect(isWhole("echo hi")).toBe(true)
  expect(isWhole(`echo ${"x".repeat(1500)}`)).toBe(true)
  expect(isWhole(`echo ${"x".repeat(2500)}`)).toBe(false)
  expect(isWhole(Array.from({ length: 700 }, (_, i) => `echo ${i}`).join("\n"))).toBe(false)
  expect(isWhole("echo ok\rrm -rf x")).toBe(false)
  expect(isWhole("echo \u001b[2Kok")).toBe(false)
  expect(isWhole("echo \u202eko")).toBe(false)
  expect(isShownWhole({ label: "a\nb", lines: [] })).toBe(false)
  // An edit of which nobody knows the change.
  expect(questionOf({ action: "edit", resources: ["a.ts"] }, undefined, FOLDER).isWhole).toBe(false)
  expect(questionOf({ action: "shell", resources: [] }, undefined, FOLDER).isWhole).toBe(false)
})

test("always is only offered when all it stands for can be read", () => {
  const ask = (save?: string[]) => questionOf({ action: "shell", resources: ["ls"], save }, shell("ls"), FOLDER).offersAlways
  expect(ask(["ls *"])).toBe(true)
  expect(ask()).toBe(false)
  expect(ask([])).toBe(false)
  expect(ask(["x".repeat(300)])).toBe(false)
})
