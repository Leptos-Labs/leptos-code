// Nothing in here may reach the real pkexec or sudo: they open a window on the screen.
import { afterAll, describe, expect, test } from "bun:test"
import { spawn, spawnSync } from "node:child_process"
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Root } from "../src/auto/root.js"

const work = realpathSync(mkdtempSync(join(tmpdir(), "leptos-code-root-")))
afterAll(() => rmSync(work, { recursive: true, force: true }))
const TAG = `leptos-code-root-test-${process.pid}`

// (what setsid --wait does, for a Mac, which has none: there Leptos Code itself turns sudo down)
const SETSID = `[ "$1" = --wait ] && shift
exec perl -MPOSIX -e '$pid = fork; if (!$pid) { setsid; exec @ARGV; exit 127 } $SIG{TERM} = "IGNORE"; waitpid $pid, 0; exit($? & 127 ? 128 + ($? & 127) : $? >> 8)' "$@"`
let made = 0
// (pkexec empties the environment and starts in root's home)
function pathWith(script = 'cd /; exec env -i PATH=/usr/bin:/bin HOME=/nowhere "$@"') {
  const folder = join(work, `bin-${++made}`)
  mkdirSync(folder)
  for (const [name, text] of Object.entries({ pkexec: script, sudo: "exit 99", ...(!Bun.which("setsid") && { setsid: SETSID }) })) {
    writeFileSync(join(folder, name), `#!/bin/sh\n${text}\n`)
    chmodSync(join(folder, name), 0o755)
  }
  return `${folder}:${process.env.PATH}`
}
const run = (command: string, path = pathWith()) => {
  const { stdout, status } = spawnSync("bash", ["-c", Root.withPkexec(command)], {
    env: { ...process.env, PATH: path },
    cwd: work,
    encoding: "utf8",
    timeout: 8000,
  })
  return [stdout.trimEnd(), status]
}
const running = (tag: string) => spawnSync("pgrep", ["-f", `^${tag}`], { encoding: "utf8" }).stdout.trim() !== ""
const until = async (isSo: () => boolean) => {
  for (const end = Date.now() + 6000; !isSo() && Date.now() < end; ) await Bun.sleep(30)
  return isSo()
}

test.each([
  "sudo ls",
  "ls && sudo ls",
  "FOO=1 sudo ls",
  "x | sudo tee a",
  "bash -c 'sudo ls'",
  "timeout 5 sudo ls",
  "doas ls",
  "su -c ls",
  "pkexec ls",
  "/usr/bin/sudo ls",
  "\\sudo ls",
])("%p becomes root", (command) => expect(Root.becomesRoot(command)).toBeTruthy())
test.each([
  "ls sudo",
  "echo 'sudo ls'",
  "grep -rn sudo .",
  "git commit -m 'use sudo'",
  "# sudo ls\nls",
  "cat <<EOF\nsudo ls\nEOF",
  "man sudo",
])("%p doesn't", (command) => expect(Root.becomesRoot(command)).toBeUndefined())

// (Windows has no pkexec and no processes in groups: there it is always turned down, see on-windows.ts)
describe.if(process.platform !== "win32")("asking in a window", () => {
  test.each(["sudo apt install x", "sudo sh -c 'a && b > c'", 'sudo echo "a; b"'])("%p asks in the window", (command) => {
    expect(Root.refusal(command, pathWith())).toBeUndefined()
    expect(Root.withPkexec(command)).toContain("pkexec")
  })
  test.each([
    "sudo -u me ls",
    "sudo A=1 ls",
    "sudo a && b",
    "sudo a > b",
    "cd x; sudo a",
    "sudo a $(b)",
    "sudo a # b",
    "sudo a 'b",
    "sudo a\nb",
    "sudo sudo a",
    "pkexec a",
    "su",
    "sudo",
  ])("%p is turned down", (command) => {
    expect(Root.refusal(command, pathWith())).toContain('Call shell again with only "sudo COMMAND"')
    expect(Root.withPkexec(command)).toBe(command)
  })
  test("without pkexec there is nothing to ask in", () =>
    expect(Root.refusal("sudo ls", work)).toContain("pkexec isn't installed"))
  test("other commands stay what they are", () => {
    expect([Root.refusal("ls"), Root.withPkexec("ls")]).toEqual([undefined, "ls"])
  })

  test("it runs in the folder it was given, and tells how it ended", () => {
    expect(run(`sudo sh -c 'pwd; echo "$HOME"; exit 4'`)).toEqual([`${work}\n/nowhere`, 4])
    expect(run(`sudo echo "a  b" it's fine'`)).toEqual(["a  b its fine", 0])
  })
  test("no password", () => {
    expect(run("sudo touch x", pathWith("exit 126"))).toEqual([
      "(the user gave no password, so nothing ran. Don't try it again unless they ask for it)",
      126,
    ])
    expect(run("sudo touch x", pathWith("exit 127"))[0]).toContain("root was not to be had")
    // (a command of its own that ends like that did run)
    expect(run("sudo sh -c 'exit 126'")).toEqual(["", 126])
  })
  test.each(["SIGTERM", "SIGKILL"] as const)(
    "%s ends what root runs",
    async (signal) => {
      const tag = `${TAG}-${signal}`
      const child = spawn("bash", ["-c", Root.withPkexec(`sudo bash -c 'exec -a ${tag} sleep 60'`)], {
        env: { ...process.env, PATH: pathWith() },
        cwd: work,
        detached: true,
        stdio: "ignore",
      })
      expect(await until(() => running(tag))).toBe(true)
      process.kill(-child.pid!, signal)
      expect(await until(() => !running(tag))).toBe(true)
    },
    15_000,
  )
  test("a password that comes after it was stopped starts nothing", async () => {
    const ran = join(work, "late")
    const child = spawn("bash", ["-c", Root.withPkexec(`sudo touch ${ran}`)], {
      env: { ...process.env, PATH: pathWith('trap "" TERM; sleep 1; exec env -i PATH=/usr/bin:/bin "$@"') },
      cwd: work,
      detached: true,
      stdio: "ignore",
    })
    await Bun.sleep(400)
    process.kill(-child.pid!, "SIGKILL")
    await Bun.sleep(1500)
    expect(await Bun.file(ran).exists()).toBe(false)
  })
})
