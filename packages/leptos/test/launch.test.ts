import { afterAll, beforeEach, describe, expect, test } from "bun:test"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"

const MODELS = "small:1\tSmall one\t-\ttools\t32768\t-\t-\nbig\tBig \"one\"\tcloud\ttools\t200000\tthink\tvision\n"
const site = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  fetch: (request) => (request.headers.get("authorization") === "Bearer lp_key" ? new Response(MODELS) : new Response("", { status: 401 })),
})
const url = `http://127.0.0.1:${site.port}`
const root = mkdtempSync(join(tmpdir(), "leptos-launch-"))
afterAll(async () => {
  await site.stop(true)
  rmSync(root, { recursive: true, force: true })
})

const PROGRAM = `import { Launch } from ${JSON.stringify(join(import.meta.dir, "../src/launch.ts"))}; process.exit(await Launch.launch(process.argv.slice(1)))`
// (each app is a stand-in that notes how it was started)
const STAND_IN = `#!${process.execPath}
if (process.argv[2] === "--version") { console.log("2.0.0"); process.exit() }
await Bun.write(process.env.NOTED, JSON.stringify({ args: process.argv.slice(2), env: process.env, typed: process.env.READS ? (await new Response(Bun.stdin.stream()).text()) : "" }))
process.exit(Number(process.env.ENDS ?? 0))
`
let home = ""
let env: Record<string, string> = {}
const put = (file: string, text: string, mode?: number) => {
  mkdirSync(dirname(join(home, file)), { recursive: true })
  writeFileSync(join(home, file), text, { mode })
}
const got = (file: string) => readFileSync(join(home, file), "utf8")
const noted = () => JSON.parse(got("noted")) as { args: string[]; env: Record<string, string>; typed: string }
beforeEach(() => {
  home = mkdtempSync(join(root, "home "))
  env = { HOME: home, PATH: `${join(home, "bin")}:/usr/bin:/bin`, NOTED: join(home, "noted") }
  ;["claude", "codex", "opencode", "pi", "openclaw", "hermes", "dsh", "droid", "vibe", "grok"].forEach((name) => put(`bin/${name}`, STAND_IN, 0o755))
  put(".config/leptos/config", `url=${url}\nkey=lp_key\neffort=high\n`)
})
const leptos = async (args: string[], more: Record<string, string> = {}, typed = "") => {
  const run = Bun.spawn([process.execPath, "-e", PROGRAM, "--", ...args], { env: { ...env, ...more }, stdin: Buffer.from(typed), stderr: "pipe" })
  return { said: await new Response(run.stderr).text(), code: await run.exited }
}
const on = (app: string, ...args: string[]) => leptos([app, "--model", "big", "--", ...args])

describe.skipIf(process.platform === "win32")("leptos launch", async () => {
  test("Claude Code: every model slot, its window, and the app's own arguments", async () => {
    expect(await on("claude", "-p", "a b")).toEqual({ code: 0, said: `Claude Code on Big "one" at ${url}\n` })
    const { args, env } = noted()
    expect(args).toEqual(["--model", "big", "-p", "a b"])
    expect(env).toMatchObject({
      ANTHROPIC_BASE_URL: url, ANTHROPIC_AUTH_TOKEN: "lp_key", ANTHROPIC_API_KEY: "", CLAUDE_CODE_SUBAGENT_MODEL: "big",
      CLAUDE_CODE_MAX_CONTEXT_TOKENS: "200000", ANTHROPIC_DEFAULT_OPUS_MODEL: "big", ANTHROPIC_DEFAULT_HAIKU_MODEL_NAME: 'Big "one"',
      ANTHROPIC_DEFAULT_SONNET_MODEL_SUPPORTED_CAPABILITIES: "thinking",
    })
  })
  test("a small window: says so, and claims no thinking", async () => {
    expect((await leptos(["claude", "--model", "small:1"])).said).toContain("note: this model runs with a 32K window")
    expect(noted().env.ANTHROPIC_DEFAULT_OPUS_MODEL_SUPPORTED_CAPABILITIES).toBeUndefined()
  })
  test("Codex and Vibe and OpenCode: the key goes through the environment", async () => {
    await on("codex", "exec", "hi")
    expect(noted().args).toEqual(["-c", 'model_provider="leptos"', "-c", 'model_providers.leptos.name="Leptos"', "-c", `model_providers.leptos.base_url="${url}/v1"`, "-c", 'model_providers.leptos.wire_api="responses"', "-c", 'model_providers.leptos.env_key="LEPTOS_API_KEY"', "-c", "model_context_window=200000", "-m", "big", "exec", "hi"])
    expect(noted().env.LEPTOS_API_KEY).toBe("lp_key")
    await on("opencode")
    expect(noted().args).toEqual(["--standalone"])
    expect(JSON.parse(noted().env.OPENCODE_CONFIG_CONTENT!)).toMatchObject({ model: "leptos/big", provider: { leptos: { options: { baseURL: `${url}/v1` }, models: { "small:1": { limit: { context: 32768, output: 8192 } } } } } })
    put(".vibe/config.toml", "theme = 1\n")
    await on("vibe")
    await on("vibe")
    expect(noted().env.VIBE_ACTIVE_MODEL).toBe("leptos-big")
    expect(Bun.TOML.parse(got(".vibe/config.toml"))).toMatchObject({ theme: 1, providers: [{ name: "leptos", api_base: `${url}/v1` }], models: [{ name: "big", alias: "leptos-big" }] })
  })
  test("Pi, OpenClaw, Hermes and Droid: their settings keep what was in them, with a copy beside it", async () => {
    put(".pi/agent/models.json", '{"providers":{"other":{"a":1}}}')
    await on("pi")
    expect(noted().args).toEqual(["--provider", "leptos", "--model", "big"])
    expect(JSON.parse(got(".pi/agent/models.json")).providers).toMatchObject({ other: { a: 1 }, leptos: { apiKey: "lp_key", models: [{ id: "small:1", input: ["text"] }, { id: "big", reasoning: true, contextWindow: 200000, input: ["text", "image"] }] } })
    expect(got(".pi/agent/models.json.bak-leptos")).toBe('{"providers":{"other":{"a":1}}}')
    expect(statSync(join(home, ".pi/agent/settings.json")).mode & 0o777).toBe(0o600)

    put(".openclaw/openclaw.json", '{"models":{"providers":{"leptos":{"models":[{"id":"big","mine":true}]}}},"gateway":{"port":1}}')
    await on("openclaw")
    expect(noted().args).toEqual(["tui"])
    expect(JSON.parse(got(".openclaw/openclaw.json"))).toMatchObject({ gateway: { port: 1 }, models: { providers: { leptos: { models: [{ id: "small:1" }, { id: "big", mine: true }] } } }, agents: { defaults: { model: { primary: "leptos/big" } } } })

    put(".hermes/config.yaml", "display:\n  skin: blue\nmodel:\n  provider: x\n")
    await on("hermes")
    expect(Bun.YAML.parse(got(".hermes/config.yaml"))).toMatchObject({ display: { skin: "blue" }, model: { provider: "leptos", default: "big" }, providers: { leptos: { models: ["small:1", "big"] } } })

    put(".factory/settings.json", '{"customModels":[{"id":"mine"},{"id":"custom:leptos-7"}]}')
    await on("droid")
    const droid = JSON.parse(got(".factory/settings.json"))
    expect(droid.customModels.map(({ id, model }: { id: string; model?: string }) => [id, model])).toEqual([["custom:leptos-0", "big"], ["custom:leptos-1", "small:1"], ["mine", undefined]])
    expect(droid.sessionDefaultSettings).toEqual({ model: "custom:leptos-0", reasoningEffort: "none" })
  })
  test("DeepSeek Harness and Grok: a folder of their own, for the user only", async () => {
    await on("dsh")
    const patch = join(home, ".config/leptos/dsh/leptos.cordis.yml")
    expect(noted().args).toEqual(["web", "--patch", patch])
    expect(statSync(patch).mode & 0o777).toBe(0o600)
    expect(Bun.YAML.parse(readFileSync(patch, "utf8"))).toMatchObject([{ config: { model: "big" } }, { config: { providers: { leptos: { models: [{ id: "small:1" }, { id: "big", name: 'Big "one"' }] } } } }])
    await on("grok")
    put(".config/leptos/grok/config.toml", `# mine\n[ui]\ntheme = "dark"\n${got(".config/leptos/grok/config.toml")}`)
    await on("grok")
    const toml = got(".config/leptos/grok/config.toml")
    expect(toml.match(/\[model_providers\.leptos\]/g)).toHaveLength(1)
    expect(Bun.TOML.parse(toml)).toMatchObject({ ui: { theme: "dark" }, model: { "leptos/small:1": { max_completion_tokens: 16384 }, "leptos/big": { vision: true, context_window: 200000 } } })
    expect(toml).toStartWith("# mine\n")
  })
  test("settings that can't be read stay as they are, and nothing starts", async () => {
    put(".pi/agent/models.json", "{ // a comment\n}")
    const { code, said } = await on("pi")
    expect([code, existsSync(join(home, "noted"))]).toEqual([1, false])
    expect(said).toContain("can't read")
    expect(got(".pi/agent/models.json")).toBe("{ // a comment\n}")
  })
  test("it ends as the app did, and what is piped in reaches the app", async () => {
    expect((await leptos(["codex", "--model", "big"], { ENDS: "7", READS: "1" }, "a log\n")).code).toBe(7)
    expect(noted().typed).toBe("a log\n")
  })
  test("the app and the model of last time, and what else is kept there stays", async () => {
    await on("codex")
    expect(got(".config/leptos/config")).toBe(`model=big\napp=codex\nurl=${url}\nkey=lp_key\neffort=high\n`)
    expect(await leptos(["--yes"])).toEqual({ code: 0, said: `Codex on Big "one" at ${url}\n` })
  })
  test.each([
    ["an app that isn't there", ["nope", "--model", "big"], 'no app "nope" — one of: claude codex'],
    ["an app that isn't installed", ["vibe-desktop", "--model", "big"], "Mistral Vibe Desktop isn't installed — https://docs.mistral.ai"],
    ["a model that isn't there", ["codex", "--model", "nope"], 'no model called "nope"'],
    ["a model that was left out", ["codex", "--model", "--yes"], "--model needs a model"],
  ])("%s: says so", async (_, args, why) => {
    const { code, said } = await leptos(args)
    expect(code).toBe(1)
    expect(said).toContain(why)
  })
  test("not signed in: says how", async () => {
    put(".config/leptos/config", "")
    expect(await leptos(["codex"])).toEqual({ code: 1, said: "leptos: sign in first: leptos login <the address of your Leptos>\n" })
  })
  // (setsid gives it a terminal of its own, as a shell does; macOS has no setsid)
  test.skipIf(process.platform !== "linux")("without an app: a menu, and then one of models; what is typed after it is for the app", async () => {
    let seen = ""
    const terminal = new Bun.Terminal({ cols: 100, rows: 40, data: (_, data) => void (seen += Buffer.from(data).toString()) })
    const run = Bun.spawn(["setsid", "--ctty", "--wait", process.execPath, "-e", PROGRAM], { env: { ...env, READS: "1" }, terminal })
    const answer = async (to: string, typed: string) => {
      while (!seen.includes(to)) await Bun.sleep(20)
      terminal.write(typed)
    }
    await answer("App [1]: ", "2\r")
    await answer("Model [1]: ", "2\r")
    await answer("Codex on Big", "typed later\n\x04")
    expect(await run.exited).toBe(0)
    expect(seen).toMatch(/ 1\) claude {7}Claude Code\r\n/)
    expect(seen).toMatch(/vibe-desktop Mistral Vibe Desktop · not installed/)
    expect(noted().typed).toBe("typed later\n")
  })
  test("signing out takes the key out of Vibe's own file too", async () => {
    const { Launch } = await import("../src/launch.js")
    put(".vibe/.env", "OTHER=1\nLEPTOS_API_KEY=lp_key\n")
    Launch.forgetKey({ HOME: home })
    expect(got(".vibe/.env")).toBe("OTHER=1\n")
  })
})
