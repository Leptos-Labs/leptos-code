import { afterEach, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Trust } from "../src/trust.js"
import { whoElseCanOpen } from "./who-may-read.js"

const made: string[] = []
afterEach(() => made.splice(0).forEach((folder) => rmSync(folder, { recursive: true, force: true })))
function place() {
  const top = realpathSync.native(mkdtempSync(join(tmpdir(), "leptos-trust-")))
  made.push(top)
  const [data, home, repo] = ["data", "home", "home/repo"].map((name) => join(top, name))
  mkdirSync(join(repo, "sub"), { recursive: true })
  return { data, home, repo }
}

test("a folder with settings isn't trusted until the user says so", () => {
  const { data, home, repo } = place()
  expect(Trust.leftOut(data, repo, home)).toEqual([])
  mkdirSync(join(repo, ".opencode"))
  expect(Trust.leftOut(data, repo, home)).toEqual([])
  writeFileSync(join(repo, ".opencode", "x.ts"), "")
  writeFileSync(join(repo, "opencode.json"), "{}")
  const folders = [{ folder: repo, settings: [".opencode", "opencode.json"] }]
  expect(Trust.leftOut(data, join(repo, "sub"), home)).toEqual(folders)
  expect(Trust.has(data, repo, home)).toBe(false)
  Trust.add(data, [repo])
  expect(Trust.has(data, repo, home)).toBe(true)
  expect(Trust.leftOut(data, join(repo, "sub"), home)).toEqual([])
  expect(whoElseCanOpen(join(data, "trusted.json"))).toEqual([])
})

test("trust is for exactly that folder, not for what is cloned into it", () => {
  const { data, home, repo } = place()
  Trust.add(data, [repo])
  writeFileSync(join(repo, "sub", "opencode.jsonc"), "{}")
  expect(Trust.leftOut(data, join(repo, "sub"), home)).toEqual([{ folder: join(repo, "sub"), settings: ["opencode.jsonc"] }])
})

test("the home folder is the user's own, a folder above it isn't", () => {
  const { data, home, repo } = place()
  writeFileSync(join(home, "opencode.json"), "{}")
  expect(Trust.leftOut(data, repo, home)).toEqual([])
  writeFileSync(join(home, "..", "opencode.json"), "{}")
  expect(Trust.leftOut(data, repo, home)).toEqual([{ folder: join(home, ".."), settings: ["opencode.json"] }])
})

test("a link doesn't lend a folder the trust of another name, and a broken list trusts nothing", () => {
  const { data, home, repo } = place()
  Trust.add(data, [repo])
  symlinkSync(repo, join(home, "link"))
  expect(Trust.has(data, join(home, "link"), home)).toBe(true)
  mkdirSync(join(home, "evil"))
  expect(Trust.has(data, join(home, "evil"), home)).toBe(false)
  for (const text of ["", "[]", '{"folders":"/"}', '{"folders":[1,null]}']) {
    writeFileSync(join(data, "trusted.json"), text)
    expect(Trust.has(data, repo, home)).toBe(false)
  }
})
