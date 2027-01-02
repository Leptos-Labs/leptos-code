import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { createHash } from "node:crypto"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

const programs = [
  "leptos-code-darwin-arm64.tar.gz",
  "leptos-code-darwin-x64.tar.gz",
  "leptos-code-linux-arm64.tar.gz",
  "leptos-code-linux-x64-baseline.tar.gz",
  "leptos-code-linux-x64.tar.gz",
  "leptos-code-windows-x64.zip",
]
const folders: string[] = []
const check = (files: string[], sums = files) => {
  const folder = mkdtempSync(join(tmpdir(), "leptos-release-"))
  folders.push(folder)
  files.forEach((name) => writeFileSync(join(folder, name), name))
  writeFileSync(join(folder, "SHA256SUMS"), sums.map((name) => `${createHash("sha256").update(name).digest("hex")}  ${name}\n`).join(""))
  const run = Bun.spawnSync(["bash", join(import.meta.dir, "../script/check-release.sh"), folder])
  return { ok: run.exitCode === 0, said: run.stdout.toString() }
}
afterAll(() => folders.forEach((folder) => rmSync(folder, { recursive: true, force: true })))

// (the release is made on Linux; Windows has no bash of its own)
describe.skipIf(process.platform === "win32")("a release has every file that the installers can ask for", () => {
  let whole: ReturnType<typeof check>
  beforeAll(() => {
    whole = check(programs)
  })
  test("all of them there: good", () => {
    expect(whole.said.split("\n").filter((line) => line.startsWith("there: "))).toEqual(["SHA256SUMS", ...programs].map((name) => `there: ${name}`))
    expect(whole.ok).toBe(true)
  })
  test.each(programs)("without %s: refused", (name) => {
    const { ok, said } = check(programs.filter((one) => one !== name))
    expect(said).toContain(`missing: ${name}\n`)
    expect(ok).toBe(false)
  })
  test("a program without a checksum: refused", () => {
    const { ok, said } = check(programs, programs.slice(1))
    expect(said).toContain(`not in SHA256SUMS: ${programs[0]}\n`)
    expect(ok).toBe(false)
  })
})
