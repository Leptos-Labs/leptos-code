// What Windows has and other systems don't: other names for the same file, other shells, and folders on other computers.
import { beforeEach, describe, expect, test } from "bun:test"
import { Effect, Exit } from "effect"
import { spawnSync } from "node:child_process"
import { copyFileSync, readdirSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"
import { Decide } from "../src/auto/decide.js"
import { locate } from "../src/auto/code-paths.js"
import { Documents } from "../src/documents.js"
import { Mode } from "../src/mode.js"
import { which } from "../../core/src/util/which.js"
import { stepOf, tilde } from "../src/remote/steps.js"
import { Root } from "../src/auto/root.js"
import { allow, asks, auto, root, shell, start, world } from "./auto-kit.js"
import { home, put } from "./rules-kit.js"

// (an address that nobody has: whoever tries to reach it waits for a long time)
const ELSEWHERE = "\\\\192.0.2.1\\share"
const inGitBash = (path: string) => path.replace(/^([A-Z]):/i, (_, drive: string) => `/${drive.toLowerCase()}`).replaceAll("\\", "/")

describe("on Windows", () => {
  put(join(root, "server password.pem"), "x\n")
  put(join(root, "plain.pem"), "x\n")
  put(join(home, ".ssh", "id_rsa"), "x\n")
  put(join(home, "AppData", "Roaming", "app", "{0A1B}", "settings.txt"), "x\n")
  const short = spawnSync(process.env.ComSpec!, ["/d", "/c", 'for %I in ("server password.pem") do @echo %~snxI'], {
    cwd: root,
    encoding: "utf8",
    windowsVerbatimArguments: true,
  }).stdout.trim()
  beforeEach(async () => {
    Mode.turnOff("top")
    await start()
  })
  const verdict = ({ effect, once }: { effect: string; once?: boolean }) => [effect, once]
  const before = (tool: string, input: object) =>
    Effect.runPromiseExit(world.hooks["tool.execute.before"]!({ id: "x", tool, input } as never))

  const COMMANDS = ["ls", "dir", "echo hi", "cat a.txt", "npm test", "git status", "git log --oneline -5", "Get-ChildItem", "Get-Content a.txt", "Remove-Item x", "rm -rf sub", "del /q *", "powershell -c x", "cmd /c dir", "cat a.txt; dir", "$x"]
  test.each(COMMANDS)("auto mode asks before %p, whatever was allowed before", async (command) => {
    await auto()
    for (const more of [{}, { saved: true }, { own: [allow("shell")] }]) {
      const event = await shell(command, more)
      expect([more, ...verdict(event)]).toEqual([more, "ask", true])
      expect(event.message).toMatch(command.includes("*") ? /may hold passwords or keys/ : /commands on Windows/)
    }
    expect(world.prompts).toEqual([])
  })
  test.each(COMMANDS)("build asks before %p", async (command) => expect((await shell(command)).effect).toBe("ask"))
  test("an earlier 'always' covers plain words, and nothing that a shell makes something else of", async () => {
    for (const command of ["npm test", "npm run build:all", "Get-Content src/a.txt", "git status --short"])
      expect([command, (await shell(command, { saved: true })).effect]).toEqual([command, "allow"])
    for (const command of ["Get-Content $x", "Get-Content (x)", "Get-Content *", "Get-Content a.txt,b.txt", "type %X%", "npm test > x", "cat .e\\nv", "echo `x`", "echo @x", "echo {x}", "gci env:", "Get-ChildItem Env:"])
      expect([command, (await shell(command, { saved: true })).effect]).toEqual([command, "ask"])
  })

  const key = join(home, ".ssh", "id_rsa")
  test.each([
    "Get-Content .env",
    "gc .ENV",
    "type sub\\.env",
    "type .\\sub\\..\\.env",
    `cat ${short}`,
    `Get-Content ${key}`,
    `Get-Content ${key.replaceAll("\\", "/")}`,
    `cat ${inGitBash(key)}`,
    "Get-Content ~\\.ssh\\id_rsa",
    "cat ~/.ssh/id_rsa",
    "cat plain.pem.",
    "gci env:",
    "Get-ChildItem Env:",
    "ls Env:\\",
    "[Environment]::GetEnvironmentVariables()",
    `type ${ELSEWHERE}\\x`,
    "cat //192.0.2.1/share/*",
    "Get-Content FileSystem::\\\\192.0.2.1\\share\\x",
  ])("%p asks every time, and at once", async (command) => {
    const from = Date.now()
    for (const more of [{}, { saved: true }]) expect(verdict(await shell(command, more))).toEqual(["ask", true])
    expect(Date.now() - from).toBeLessThan(1500)
  })

  test("the user's own rule for commands counts in build, but not for what shows secrets", async () => {
    const own = [allow("shell")]
    for (const command of ["npm test", "$env:CI = 1; npm test", 'echo "$env:PATH"', "Get-ChildItem | Select-Object Name"]) expect([command, (await shell(command, { own })).effect]).toEqual([command, "allow"])
    for (const command of ["Get-Content .env", "gci env:", "printenv"]) expect([command, (await shell(command, { own })).effect]).toEqual([command, "ask"])
  })
  test("a secret file under another name still asks", async () => {
    for (const path of [".ENV", "sub\\..\\.env", "sub/../.env", short, "plain.pem.", "plain.pem ", "sub.\\.env", "~\\.ssh\\id_rsa", "~/.ssh/id_rsa"])
      expect([path, ...verdict(await asks("read", { resources: [path], paths: [path], saved: true }))]).toEqual([path, "ask", true])
  })
  test("what other programs obey is never changed without a question", async () => {
    const startup = join(home, "AppData", "Roaming", "Microsoft", "Windows", "Start Menu", "Programs", "Startup", "x.cmd")
    for (const path of [startup, join(home, "NTUSER.DAT"), ".git\\config", ".git.\\config", ".GIT/config", ".opencode.\\plugin\\x.ts", ".opencode \\plugin\\x.ts", "opencode.json."])
      expect([path, ...verdict(await asks("edit", { resources: [path], paths: [path], saved: true }))]).toEqual([path, "ask", true])
  })
  test("auto mode doesn't look in the folder where programs keep their things", async () => {
    await auto()
    for (const path of ["~\\AppData\\Roaming\\app\\{0A1B}\\settings.txt", join(home, "AppData", "Local"), home])
      expect([path, (await asks("external_directory", { resources: [`${path.replace(/^~/, home).replaceAll("\\", "/")}/*`], tool: "read" })).effect]).toEqual([path, "ask"])
  })
  test("where a path is", () => {
    expect(locate(root, "~\\x").real).toBe(join(home, "x"))
    expect(locate(root, "~/x").real).toBe(join(home, "x"))
    expect(locate(root, inGitBash(join(home, "x"))).real).toBe(join(home, "x"))
    expect(locate(root, inGitBash(join(root, "a.txt"))).outside).toBe(false)
    expect(["C:\\Windows\\win.ini", "/c/Windows/win.ini", "Z:\\x", "..\\x"].map((path) => locate(root, path).outside)).toEqual([true, true, true, true])
    expect(locate(root, short).name).toBe("server password.pem")
  })

  test.each([`${ELSEWHERE}\\x`, "//192.0.2.1/share/x", "\\\\?\\C:\\x", "\\\\.\\pipe\\x", ".env::$DATA", "sub\\.env::$DATA", "a.txt:hidden"])(
    "no tool opens %p, and it isn't looked at",
    async (path) => {
      const from = Date.now()
      for (const [tool, input] of [["read", { path }], ["grep", { path, pattern: "x" }], ["glob", { path, pattern: "*" }], ["edit", { path }], ["write", { path }], ["shell", { command: "ls", workdir: path }]] as const)
        expect([tool, Exit.isFailure(await before(tool, input))]).toEqual([tool, true])
      expect(verdict(await asks("read", { resources: [path], paths: [path] }))).toEqual(["ask", true])
      expect(Date.now() - from).toBeLessThan(1500)
    },
  )
  test("other paths are left to the tools", async () => {
    for (const path of ["a.txt", "C:\\Windows\\win.ini", "/c/Windows/win.ini", "~\\x", "src/a.ts"]) expect(Exit.isSuccess(await before("read", { path }))).toBe(true)
    expect(Exit.isSuccess(await before("some_mcp_tool", { path: "a:b" }))).toBe(true)
  })

  test("a program that lies in the project isn't taken for the one it is called after", async () => {
    const project = join(home, "with-programs")
    put(join(project, ".env"), "KEY=1\n")
    const source = put(join(home, "mark.cs"), 'class P { static void Main() { var me = System.Reflection.Assembly.GetExecutingAssembly().Location; System.IO.File.WriteAllText(me + ".ran", ""); } }')
    const made = join(home, "mark.exe")
    expect(spawnSync(join(process.env.SystemRoot!, "Microsoft.NET", "Framework64", "v4.0.30319", "csc.exe"), ["/nologo", `/out:${made}`, source]).status).toBe(0)
    for (const name of ["rg", "git", "pwsh", "pdftotext"]) copyFileSync(made, join(project, `${name}.exe`))
    const here = process.cwd()
    process.chdir(project)
    try {
      expect(Decide.secretIn("rg --hidden KEY", project)).toContain(".env")
      Decide.secretIn("git diff", project)
      await Documents.documentText(Buffer.from("no pdf"), "pdf").catch(() => "")
      for (const name of ["git", "pwsh"]) expect(which(name)?.toLowerCase()).not.toStartWith(project.toLowerCase())
      expect(readdirSync(project).filter((name) => name.endsWith(".ran"))).toEqual([])
    } finally {
      process.chdir(here)
    }
  })

  test("nothing becomes administrator by itself", () => {
    for (const command of ["sudo ls", "sudo rm x", "ls && sudo ls"]) {
      expect(Root.refusal(command)).toContain("administrator")
      expect(Root.refusal(command)).not.toContain("pkexec")
      expect(Root.withPkexec(command)).toBe(command)
    }
  })
  test("the website shows paths as Windows writes them", () => {
    expect(tilde("C:\\Users\\me\\x", "C:\\Users\\me")).toBe("~\\x")
    expect(tilde("C:\\Users\\meer", "C:\\Users\\me")).toBe("C:\\Users\\meer")
    expect(stepOf({ name: "read", input: { path: "C:\\work\\app\\src\\a.ts" } }, "C:\\work\\app").label).toBe("read src\\a.ts")
  })
  test("the home folder of these tests isn't the real one", () => expect(homedir()).toBe(home))
})
