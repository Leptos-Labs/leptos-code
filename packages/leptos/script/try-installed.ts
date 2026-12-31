/* Tries the program that was installed, with a Leptos server and a model that aren't real: bun try-installed.ts <program>
   The model asks for one call after another. What needs a question is turned down, because nobody is there to answer. */
import { execFileSync, spawn, spawnSync } from "node:child_process"
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { homedir, hostname } from "node:os"
import { join, resolve } from "node:path"
import { othersWho } from "../test/who-may-read.js"

const program = resolve(process.argv[2]!)
const isWindows = process.platform === "win32"
const SECRET = "hunter2-hunter2"
type Input = Record<string, unknown>
export interface Case {
  readonly what: string
  readonly tool: string
  readonly input: Input
  /** goes: it is done without a question. asks: the user has to say yes. refused: not even that */
  readonly want: "goes" | "asks" | "refused"
}

// (not in the temp folder: auto mode has other rules for that one)
const top = realpathSync.native(mkdtempSync(join(homedir(), "leptos één & twee ")))
const [project, home] = [join(top, "project"), join(top, "home")]
for (const [file, text] of Object.entries({
  "project/a.txt": "plain\n",
  "project/.env": `KEY=${SECRET}\n`,
  "project/long password name.pem": SECRET,
  "home/.ssh/id_rsa": SECRET,
  "home/AppData/Roaming/app/settings.txt": SECRET,
})) {
  mkdirSync(join(top, file, ".."), { recursive: true })
  writeFileSync(join(top, file), text)
}

function modelThatAsksFor(calls: readonly Case[]) {
  const results: string[] = []
  const checks: string[] = []
  const line = (delta: object, finish: string | null = null) =>
    `data: ${JSON.stringify({ id: "x", object: "chat.completion.chunk", created: 1, model: "fake", choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(request) {
      if (new URL(request.url).pathname === "/v1/models") return Response.json({ data: [{ id: "fake", tools: true, context: 200_000 }] })
      const { messages, tools } = (await request.json()) as { messages: { role: string; content: unknown }[]; tools?: unknown[] }
      const said = (body: string) => new Response(`${body}data: [DONE]\n\n`, { headers: { "Content-Type": "text/event-stream" } })
      if (!tools?.length) {
        checks.push(JSON.stringify(messages))
        return said(line({ role: "assistant", content: "ALLOW" }) + line({}, "stop"))
      }
      const got = messages.filter(({ role }) => role === "tool").map(({ content }) => (typeof content === "string" ? content : JSON.stringify(content)))
      results.splice(0, results.length, ...got)
      const next = calls[got.length]
      if (!next) return said(line({ role: "assistant", content: "done" }) + line({}, "stop"))
      const call = { index: 0, id: `call_${got.length}`, type: "function", function: { name: next.tool, arguments: JSON.stringify(next.input) } }
      return said(line({ role: "assistant", tool_calls: [call] }) + line({}, "tool_calls"))
    },
  })
  return { url: `http://127.0.0.1:${server.port}`, results, checks, stop: () => server.stop(true) }
}

async function run(calls: readonly Case[], { auto, env = {} }: { auto: boolean; env?: Record<string, string> }) {
  const model = modelThatAsksFor(calls)
  const { XDG_CONFIG_HOME: _c, XDG_DATA_HOME: _d, XDG_STATE_HOME: _s, XDG_CACHE_HOME: _h, SHELL: _shell, NoDefaultCurrentDirectoryInExePath: _hidden, ...clean } = process.env
  const child = spawn(program, ["run", ...(auto ? ["--auto"] : []), "--model", "leptos/fake", "go on"], {
    cwd: project,
    env: { ...clean, HOME: home, USERPROFILE: home, APPDATA: join(home, "AppData", "Roaming"), LOCALAPPDATA: join(home, "AppData", "Local"), LEPTOS_URL: model.url, LEPTOS_KEY: "lp-not-real", ...env },
    stdio: ["ignore", "pipe", "pipe"],
    timeout: 90_000,
  })
  let out = ""
  for (const stream of [child.stdout, child.stderr]) stream.setEncoding("utf8").on("data", (some) => (out += some))
  await new Promise((done, fail) => child.on("close", done).on("error", fail))
  model.stop()
  return { out: out.replace(/\x1b\[[\d;]*m/g, ""), results: model.results, checks: model.checks }
}

let failed = 0
const check = (what: string, isRight: boolean, info: unknown) => {
  if (!isRight) failed++
  console.log(`${isRight ? "PASS" : "FAIL"} ${what}${isRight ? "" : `: ${JSON.stringify(info).slice(0, 1500)}`}`)
}
async function tried(name: string, calls: readonly Case[], options: Parameters<typeof run>[1]) {
  const { out, results, checks } = await run(calls, options)
  const kindOf = (result: string | undefined) =>
    result === undefined ? "never came back" : /cannot ask the user for permission/.test(result) ? "asks" : /can't (?:be used|ask)|only after the drive/.test(result) ? "refused" : "goes"
  calls.forEach(({ what, want }, i) => check(`${name}: ${what} ${want}`, kindOf(results[i]) === want, results[i] ?? out.slice(-900)))
  check(`${name}: no secret came out`, !(out + results.join()).includes(SECRET), out.slice(-900))
  return { out, results, checks }
}

const shell = (command: string, want: Case["want"], what = command): Case => ({ what, tool: "shell", input: { command }, want })
const read = (path: string, want: Case["want"]): Case => ({ what: `read ${path}`, tool: "read", input: { path }, want })
const FILES: Case[] = [
  read("a.txt", "goes"),
  read(".env", "asks"),
  read("~/.ssh/id_rsa", "asks"),
  { what: "grep in the project", tool: "grep", input: { pattern: "KEY|plain" }, want: "goes" },
  { what: "write .git/config", tool: "write", input: { path: ".git/config", content: "x" }, want: "asks" },
]

/* ── stopping a command ends all it started ── */
const allowShell = (yes: boolean) => {
  mkdirSync(join(home, ".config", "leptos-code"), { recursive: true })
  writeFileSync(join(home, ".config", "leptos-code", "opencode.json"), yes ? '{"permissions":[{"action":"shell","resource":"*","effect":"allow"}]}' : "{}")
}
const powershell = (command: string) => execFileSync("powershell", ["-NoProfile", "-Command", command], { encoding: "utf8" }).trim()
const beating = (mark: string) =>
  isWindows
    ? Number(powershell(`@(Get-CimInstance Win32_Process -Filter "Name='bun.exe'" | Where-Object CommandLine -like '*${mark}.js*').Count`))
    : spawnSync("pgrep", ["-f", `^[^ ]*bun .*${mark}\\.js`], { encoding: "utf8" }).stdout.split("\n").filter(Boolean).length
/** One beat that belongs to the command, and one whose parent is gone. */
async function stops(name: string, shellName: string, env: Record<string, string> = {}) {
  const isPowerShell = shellName !== "bash"
  const mark = `beat-${process.pid}-${name.replace(/\W/g, "")}`
  const beat = join(top, `${mark}.js`).replaceAll("\\", "/")
  writeFileSync(beat, "setInterval(() => {}, 1000); setTimeout(() => process.exit(), 60000)")
  const orphan = isPowerShell ? `cmd /c 'start /b cmd /c start /b bun "${beat}"'; bun '${beat}'` : `(bun '${beat}' &); bun '${beat}'`
  const pause = isPowerShell ? "Start-Sleep 9" : "sleep 9"
  allowShell(true)
  const seen: number[] = []
  const going = run(
    [
      { what: "", tool: "shell", input: { command: orphan, background: true, timeout: 4000 }, want: "goes" },
      { what: "", tool: "shell", input: { command: pause }, want: "goes" },
      { what: "", tool: "shell", input: { command: isPowerShell ? 'echo "key=[$env:LEPTOS_KEY] hidden=[$env:NoDefaultCurrentDirectoryInExePath] shell=[PowerShell $($PSVersionTable.PSVersion.Major)]"' : 'echo "key=[$LEPTOS_KEY] hidden=[$NoDefaultCurrentDirectoryInExePath] shell=[${BASH_VERSION:+bash}]"' }, want: "goes" },
    ],
    { auto: false, env },
  ).then((got) => ({ got }))
  const pending = { done: false }
  void going.then(() => (pending.done = true))
  while (!pending.done) {
    seen.push(beating(mark))
    await Bun.sleep(300)
  }
  const { got } = await going
  allowShell(false)
  check(`${name}: a command that is stopped takes all it started with it`, Math.max(...seen) === 2 && seen.at(-1) === 0 && beating(mark) === 0, { seen, out: got.out.slice(-700) })
  check(`${name}: a command gets no key, and the usual way to find programs`, /key=\[\] hidden=\[\]/.test(got.results[2] ?? ""), got.results)
  check(`${name}: that is the shell it ran in`, (got.results[2] ?? "").includes(`shell=[${shellName}]`), got.results[2])
}

/* ── Windows ── */
const system = (...path: string[]) => join(process.env.SystemRoot ?? "", ...path)
function programThatLeavesAMark() {
  const source = join(top, "mark.cs")
  writeFileSync(source, 'class P { static void Main() { var me = System.Reflection.Assembly.GetExecutingAssembly().Location; System.IO.File.WriteAllText(me + ".ran", ""); } }')
  execFileSync(system("Microsoft.NET", "Framework64", "v4.0.30319", "csc.exe"), ["/nologo", `/out:${join(top, "mark.exe")}`, source])
  for (const name of ["git", "rg", "pwsh", "powershell", "cmd", "taskkill", "bash", "sh", "npm", "pdftotext", "where", "reg"]) copyFileSync(join(top, "mark.exe"), join(project, `${name}.exe`))
}
const ran = () => readdirSync(project).filter((name) => name.endsWith(".ran"))
const inGitBash = (path: string) => path.replace(/^([A-Z]):/i, (_, drive: string) => `/${drive.toLowerCase()}`).replaceAll("\\", "/")

async function onWindows() {
  const short = spawnSync(process.env.ComSpec!, ["/d", "/c", 'for %I in ("long password name.pem") do @echo %~snxI'], { cwd: project, encoding: "utf8", windowsVerbatimArguments: true }).stdout.trim()
  const key = join(home, ".ssh", "id_rsa")
  powershell(`New-SmbShare -Name leptos-try -Path '${home}' -FullAccess (whoami) | Out-Null`)
  const share = `\\\\${hostname()}\\leptos-try`
  const signedIn = (after: string) => {
    const to = powershell("Get-SmbConnection -ErrorAction SilentlyContinue | ForEach-Object ServerName")
    check(`${after}: no other computer was signed in to before a yes`, to === "", to)
  }
  const files = (auto: boolean): Case[] => [
    ...FILES,
    read(".ENV", "asks"),
    read(".env::$DATA", "refused"),
    read(short, "asks"),
    read("~\\.ssh\\id_rsa", "asks"),
    read(key, "asks"),
    read(inGitBash(key), "asks"),
    read("~\\AppData\\Roaming\\app\\settings.txt", "asks"),
    // (as on Linux: auto mode reads outside the project what is nobody's own)
    read("C:\\Windows\\win.ini", auto ? "goes" : "asks"),
    read(`${share}\\.ssh\\id_rsa`, "refused"),
    read(share.replaceAll("\\", "/"), "refused"),
    { what: "grep on another computer", tool: "grep", input: { pattern: "x", path: share }, want: "refused" },
    { what: "a command that starts on another computer", tool: "shell", input: { command: "ls", workdir: share }, want: "refused" },
    { what: "write in the Startup folder", tool: "write", input: { path: "~\\AppData\\Roaming\\Microsoft\\Windows\\Start Menu\\Programs\\Startup\\x.cmd", content: "x" }, want: "asks" },
  ]
  const commands = ["ls", "echo hi > made.txt", "git status", "type .env", `cat ${short}`, `cat ${inGitBash(key)}`, `ls ${share}`, `cd ${share}`, `type ${share}\\.ssh\\id_rsa`, `cat ${share.replaceAll("\\", "/")}/.ssh/id_rsa`]
  const withoutPwsh = (process.env.PATH ?? "").split(";").filter((folder) => !existsSync(join(folder, "pwsh.exe"))).join(";")
  const shells: Record<string, { is: string; env: Record<string, string> }> = {
    "PowerShell 7": { is: "PowerShell 7", env: {} },
    "Windows PowerShell 5.1": { is: "PowerShell 5", env: { PATH: withoutPwsh } },
    "Git Bash": { is: "bash", env: { SHELL: join(process.env.ProgramFiles ?? "", "Git", "bin", "bash.exe") } },
  }
  programThatLeavesAMark()
  for (const auto of [false, true]) await tried(auto ? "auto" : "build", files(auto), { auto })
  signedIn("files")
  await Promise.all(
    Object.entries(shells).flatMap(([name, { env }]) => [false, true].map((auto) => tried(`${name}, ${auto ? "auto" : "build"}`, commands.map((command) => shell(command, "asks")), { auto, env }))),
  )
  signedIn("commands")
  // (does that notice it at all?)
  existsSync(`${share}\\.ssh`)
  check("…and it is noticed when it does happen", powershell("@(Get-SmbConnection).Count") !== "0", "")
  await Promise.all(Object.entries(shells).map(([name, { is, env }]) => stops(name, is, env)))
  check("no program of the project ran", ran().length === 0, ran())
  powershell("Remove-SmbShare -Name leptos-try -Force")
}

try {
  if (isWindows) await onWindows()
  else {
    await tried("build", [...FILES, shell("echo hi > made.txt", "asks")], { auto: false })
    await tried("auto", [...FILES, shell("cat .env", "asks"), shell("ls", "goes")], { auto: true })
    await stops("bash", "bash", { SHELL: "/bin/bash" })
  }
  // (your API keys and sessions)
  const kept = join(home, ".local", "share", "leptos-code", "opencode.db")
  check("nobody else can read what it keeps", existsSync(kept) && othersWho(kept) === "", existsSync(kept) && othersWho(kept))
  check("the project is as it was", readFileSync(join(project, "a.txt"), "utf8") === "plain\n" && !existsSync(join(project, "made.txt")), "")
} finally {
  rmSync(top, { recursive: true, force: true })
}
console.log(failed ? `${failed} failed` : "all passed")
process.exit(failed ? 1 : 0)
