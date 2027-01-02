export * as Launch from "./launch.js"

import { spawn, spawnSync } from "node:child_process"
import { accessSync, chmodSync, closeSync, constants, copyFileSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, readlinkSync, readSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs"
import { homedir } from "node:os"
import { delimiter, dirname, isAbsolute, join } from "node:path"
import { SignIn } from "./signin.js"

type Env = NodeJS.ProcessEnv
interface Model {
  readonly id: string
  readonly name: string
  readonly context: number
  readonly thinks: boolean
  readonly sees: boolean
}
interface Picked extends SignIn.Account {
  readonly model: Model
  readonly models: readonly Model[]
  readonly env: Env
  readonly args: readonly string[]
}
interface Start {
  readonly command: string
  readonly args: readonly string[]
  readonly env: Env
  /** It goes on by itself when this program is done. */
  readonly alone?: string
}
interface App {
  readonly name: string
  readonly install: string
  readonly find?: (env: Env, quick: boolean) => string | undefined
  readonly start: (picked: Picked, found: string) => Start
}

const ASK_MS = 20_000
const MODEL_HELP = "(leptos models lists them)"

class Stop extends Error {}
const stop = (why: string): never => {
  throw new Stop(why)
}
const tell = (text: string) => process.stderr.write(`${text}\n`)
// (a double-quoted string is written the same in JSON, TOML and YAML)
const quoted = (text: string) => JSON.stringify(text)
const home = (env: Env) => env.HOME || homedir()
const ownFolder = (env: Env, name: string) => {
  const folder = join(env.XDG_CONFIG_HOME || join(home(env), ".config"), "leptos", name)
  mkdirSync(folder, { recursive: true })
  chmodSync(folder, 0o700)
  return folder
}
const textOf = (file: string) => (existsSync(file) ? readFileSync(file, "utf8") : "")

function replacePrivately(file: string, text: string) {
  writeFileSync(`${file}.leptos`, text, { mode: 0o600 })
  chmodSync(`${file}.leptos`, 0o600)
  renameSync(`${file}.leptos`, file)
}

type Fields = Record<string, unknown>
const fieldsOf = (value: unknown): Fields => (value && typeof value === "object" && !Array.isArray(value) ? (value as Fields) : {})
const listOf = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : [])

/** Changes the settings of another program in place. What was there is kept beside it. */
function edit(file: string, change: (settings: Fields) => Fields) {
  const format = /\.ya?ml$/.test(file)
    ? { parse: Bun.YAML.parse, text: (value: unknown) => `${Bun.YAML.stringify(value, null, 2)}\n` }
    : { parse: JSON.parse, text: (value: unknown) => `${JSON.stringify(value, null, 2)}\n` }
  const before = textOf(file)
  const settings = (() => {
    try {
      return before.trim() ? fieldsOf(format.parse(before)) : {}
    } catch (e) {
      return stop(`can't read ${file}, so it stays as it is: ${(e as Error).message}`)
    }
  })()
  if (before) copyFileSync(file, `${file}.bak-leptos`)
  mkdirSync(dirname(file), { recursive: true })
  // (it has the key in it: one that is new is for the user only)
  writeFileSync(file, format.text(change(settings)), { mode: 0o600 })
}

const inputsOf = ({ sees }: Model) => (sees ? ["text", "image"] : ["text"])

/* ── Mistral Vibe: the terminal program and the desktop app read the same settings ── */
const vibeFolder = (env: Env) => env.VIBE_HOME || join(home(env), ".vibe")
function setUpVibe({ url, model, env }: Picked) {
  const file = join(vibeFolder(env), "config.toml")
  const alias = `leptos-${model.id}`
  mkdirSync(dirname(file), { recursive: true })
  const before = textOf(file)
  const provider = `\n[[providers]]\nname = "leptos"\napi_base = ${quoted(`${url}/v1`)}\napi_key_env_var = "LEPTOS_API_KEY"\napi_style = "openai"\nbackend = "generic"\n`
  const entry = `\n[[models]]\nname = ${quoted(model.id)}\nprovider = "leptos"\nalias = ${quoted(alias)}\n`
  const added = `${/^name = "leptos"$/m.test(before) ? "" : provider}${before.includes(`alias = ${quoted(alias)}`) ? "" : entry}`
  if (added || !before) writeFileSync(file, before + added)
  return alias
}
const keyLine = /^LEPTOS_API_KEY=/
const vibeKeys = (env: Env) => join(vibeFolder(env), ".env")
// (started from its menu later on, the desktop app gets nothing from here: it reads the key from its own file)
function keepVibeKey({ env, key }: Picked) {
  const others = textOf(vibeKeys(env)).split("\n").filter((line) => line && !keyLine.test(line))
  replacePrivately(vibeKeys(env), [...others, `LEPTOS_API_KEY=${key}`, ""].join("\n"))
}
/** Signing out takes the key out of the settings of other programs too. */
export function forgetKey(env: Env = process.env) {
  const lines = textOf(vibeKeys(env)).split("\n")
  if (lines.some((line) => keyLine.test(line))) replacePrivately(vibeKeys(env), lines.filter((line) => !keyLine.test(line)).join("\n"))
}

const SKIPPED = [".cache", "Trash", ".git", "node_modules", ".npm", ".cargo", ".rustup", ".ollama", ".steam", "steamapps", ".wine", ".var", "__pycache__", "site-packages"]
function findVibeDesktop(env: Env, quick: boolean) {
  if (env.LEPTOS_VIBE_DESKTOP) return env.LEPTOS_VIBE_DESKTOP
  const command = which("le-chat-desktop", env) ?? which("vibe-desktop", env)
  if (command) return command
  const last = SignIn.recall("vibe_desktop", env)
  if (last && existsSync(last)) return last
  // (an AppImage adds itself to the menu the first time it starts)
  const inMenu = [join(env.XDG_DATA_HOME || join(home(env), ".local", "share"), "applications"), "/usr/share/applications"]
    .filter((folder) => existsSync(folder))
    .flatMap((folder) => readdirSync(folder).filter((name) => /^(?:ai\.mistral\.lechat.*|le-chat-desktop)\.desktop$/.test(name)).map((name) => join(folder, name)))
    .map((file) => /^Exec=(?:"([^"]*)"|(\S*))/m.exec(readFileSync(file, "utf8")))
    .map((found) => found?.[1] ?? found?.[2] ?? "")
    .find((file) => file && existsSync(file))
  if (inMenu) return inMenu
  if (!quick) tell(`Looking for Vibe Desktop in ${home(env)}…`)
  const leftOut = [...SKIPPED.flatMap((name) => ["-o", "-name", name]).slice(1), "-o", "-path", join(home(env), ".local/share/containers")]
  const { stdout } = spawnSync("find", [home(env), "-xdev", "(", ...leftOut, ")", "-prune", "-o", "-type", "f", "-iname", "*vibe*.appimage", "-print"], { encoding: "utf8", timeout: quick ? 3000 : 60_000 })
  return (stdout ?? "")
    .split("\n")
    .filter((file) => file && existsSync(file))
    .map((file) => ({ file, changed: statSync(file).mtimeMs }))
    .sort((a, b) => b.changed - a.changed)[0]?.file
}
// (by what runs, not by command lines: those name files for all sorts of reasons)
const isVibeOpen = (app: string) =>
  existsSync("/proc") &&
  readdirSync("/proc").filter((name) => /^\d+$/.test(name)).some((id) => {
    try {
      const program = readlinkSync(`/proc/${id}/exe`)
      return program === app || /\/le-chat-desktop$|\/\.mount_[Vv]ibe[^/]*\//.test(program)
    } catch {
      return false
    }
  })

/* ── the apps: each gets the little it needs to run on the picked model ── */
export const APPS: Readonly<Record<string, App>> = {
  claude: {
    name: "Claude Code",
    install: "https://docs.claude.com/en/docs/claude-code/setup (curl -fsSL https://claude.ai/install.sh | bash)",
    start({ url, key, model, args }, command) {
      // (its own prompt is long: a small window compacts the chat all the time)
      if (model.context && model.context < 65_536) tell(`note: this model runs with a ${Math.floor(model.context / 1024)}K window — give it more under Admin → Models → the model → context`)
      const slots = ["OPUS", "SONNET", "HAIKU", "FABLE"].map((slot) => `ANTHROPIC_DEFAULT_${slot}_MODEL`)
      return {
        command,
        args: ["--model", model.id, ...args],
        env: {
          ANTHROPIC_BASE_URL: url, ANTHROPIC_AUTH_TOKEN: key, ANTHROPIC_API_KEY: "", ANTHROPIC_MODEL: model.id, ANTHROPIC_DEFAULT_MODEL: model.id,
          CLAUDE_CODE_SUBAGENT_MODEL: model.id, CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
          ...Object.fromEntries(slots.flatMap((slot) => [[slot, model.id], [`${slot}_NAME`, model.name], ...(model.thinks ? [[`${slot}_SUPPORTED_CAPABILITIES`, "thinking"]] : [])])),
          ...(model.context && { CLAUDE_CODE_MAX_CONTEXT_TOKENS: String(model.context) }),
        },
      }
    },
  },
  codex: {
    name: "Codex",
    install: "npm install -g @openai/codex",
    // (its settings stay untouched: the provider goes on the command line, the key through the environment)
    start({ url, key, model, args }, command) {
      const settings = ['model_provider="leptos"', 'model_providers.leptos.name="Leptos"', `model_providers.leptos.base_url=${quoted(`${url}/v1`)}`, 'model_providers.leptos.wire_api="responses"', 'model_providers.leptos.env_key="LEPTOS_API_KEY"', ...(model.context ? [`model_context_window=${model.context}`] : [])]
      return { command, args: [...settings.flatMap((setting) => ["-c", setting]), "-m", model.id, ...args], env: { LEPTOS_API_KEY: key, OPENAI_API_KEY: key } }
    },
  },
  opencode: {
    name: "OpenCode",
    install: "https://opencode.ai (curl -fsSL https://opencode.ai/install | bash)",
    start({ url, key, model, models, env, args }, command) {
      const content = {
        $schema: "https://opencode.ai/config.json",
        provider: {
          leptos: {
            npm: "@ai-sdk/openai-compatible", name: "Leptos", options: { baseURL: `${url}/v1`, apiKey: key },
            models: Object.fromEntries(models.map((one) => [one.id, {
              name: one.name,
              ...(one.context && { limit: { context: one.context, output: Math.min(8192, Math.floor(one.context / 4)) } }),
              ...(one.sees && { modalities: { input: ["text", "image"], output: ["text"] } }),
              ...(one.thinks && { reasoning: true }),
            }])),
          },
        },
        model: `leptos/${model.id}`,
      }
      // (the shared service of version 2 wouldn't see these settings; version 1 needs the model named)
      const major = Number(/\d+/.exec(spawnSync(command, ["--version"], { encoding: "utf8", env }).stdout ?? "")?.[0] ?? 0)
      const usual = major >= 2 ? ["--standalone"] : ["--model", `leptos/${model.id}`]
      return { command, args: args.length ? args : usual, env: { OPENCODE_CONFIG_CONTENT: JSON.stringify(content) } }
    },
  },
  pi: {
    name: "Pi",
    install: "npm install -g @mariozechner/pi-coding-agent",
    start({ url, key, model, models, env, args }, command) {
      const folder = env.PI_CODING_AGENT_DIR || join(home(env), ".pi", "agent")
      edit(join(folder, "models.json"), (settings) => {
        const providers = fieldsOf(settings.providers)
        const list = models.map((one) => ({ id: one.id, name: one.name, input: inputsOf(one), ...(one.thinks && { reasoning: true }), ...(one.context && { contextWindow: one.context }) }))
        return { ...settings, providers: { ...providers, leptos: { ...fieldsOf(providers.leptos), baseUrl: `${url}/v1`, api: "openai-completions", apiKey: key, models: list } } }
      })
      edit(join(folder, "settings.json"), (settings) => ({ ...settings, defaultProvider: "leptos", defaultModel: model.id }))
      const names = ["--provider", "--model", "--session", "--fork", "--session-dir", "--models", "--tools", "-t"]
      return { command, args: args.some((one) => names.includes(one)) ? args : ["--provider", "leptos", "--model", model.id, ...args], env: {} }
    },
  },
  openclaw: {
    name: "OpenClaw",
    install: "npm install -g openclaw@latest",
    start({ url, key, model, models, env, args }, command) {
      const file = env.OPENCLAW_CONFIG_PATH || join(home(env), ".openclaw", "openclaw.json")
      edit(file, (settings) => {
        const section = fieldsOf(settings.models)
        const providers = fieldsOf(section.providers)
        const mine = fieldsOf(providers.leptos)
        const before = new Map(listOf(mine.models).map((one) => [fieldsOf(one).id, fieldsOf(one)]))
        const list = models.map((one) => ({ ...before.get(one.id), id: one.id, name: one.name, input: inputsOf(one), cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, ...(one.thinks && { reasoning: true }), ...(one.context && { contextWindow: one.context }) }))
        const agents = fieldsOf(settings.agents)
        const defaults = fieldsOf(agents.defaults)
        return {
          ...settings,
          models: { ...section, providers: { ...providers, leptos: { ...mine, baseUrl: `${url}/v1`, apiKey: key, api: "openai-completions", models: list } } },
          agents: { ...agents, defaults: { ...defaults, model: { ...fieldsOf(defaults.model), primary: `leptos/${model.id}` } } },
        }
      })
      tell(`OpenClaw's config now has Leptos as a provider (${file}); its gateway has to run (openclaw gateway status).`)
      return { command, args: args.length ? args : ["tui"], env: {} }
    },
  },
  hermes: {
    name: "Hermes Agent",
    install: "https://hermes-agent.nousresearch.com (curl -fsSL https://hermes-agent.nousresearch.com/install.sh | bash)",
    start({ url, key, model, models, env, args }, command) {
      edit(join(env.HERMES_HOME || join(home(env), ".hermes"), "config.yaml"), (settings) => {
        const providers = fieldsOf(settings.providers)
        return {
          ...settings,
          model: { ...fieldsOf(settings.model), provider: "leptos", default: model.id, base_url: `${url}/v1`, api_key: key },
          providers: { ...providers, leptos: { ...fieldsOf(providers.leptos), name: "Leptos", api: `${url}/v1`, api_key: key, api_mode: "chat_completions", default_model: model.id, models: models.map(({ id }) => id) } },
        }
      })
      return { command, args, env: {} }
    },
  },
  dsh: {
    name: "DeepSeek Harness",
    install: "npm install -g @deepseek-ai/dsh",
    start({ url, key, model, models, env, args }, command) {
      const folder = ownFolder(env, "dsh")
      const file = join(folder, "leptos.cordis.yml")
      const route = {
        displayName: "Leptos", apiKeyEnv: "LEPTOS_API_KEY", api: "openai-completions", baseURL: `${url}/v1`,
        models: models.map((one) => ({ id: one.id, name: one.name, input: inputsOf(one), ...(one.context && { contextWindow: one.context }) })),
      }
      replacePrivately(file, `${Bun.YAML.stringify([{ id: "agent-default-model", config: { provider: "leptos", model: model.id } }, { id: "llm-pi-ai", config: { providers: { leptos: route } } }], null, 2)}\n`)
      // (of an earlier launcher: dsh doesn't read it any more)
      rmSync(join(folder, "settings.yaml"), { force: true })
      return { command, args: ["web", "--patch", file, ...args], env: { LEPTOS_API_KEY: key } }
    },
  },
  droid: {
    name: "Droid",
    install: "https://docs.factory.ai/cli/getting-started/quickstart",
    start({ url, key, model, models, env, args }, command) {
      edit(join(home(env), ".factory", "settings.json"), (settings) => {
        const mine = [...models.filter(({ id }) => id === model.id), ...models.filter(({ id }) => id !== model.id)].map((one, index) => ({
          model: one.id, displayName: one.name, baseUrl: `${url}/v1`, apiKey: key, provider: "generic-chat-completion-api",
          maxOutputTokens: one.context ? Math.min(64_000, Math.floor(one.context / 2)) : 64_000, supportsImages: one.sees, id: `custom:leptos-${index}`, index,
        }))
        const session = fieldsOf(settings.sessionDefaultSettings)
        return {
          ...settings,
          customModels: [...mine, ...listOf(settings.customModels).filter((one) => !String(fieldsOf(one).id ?? "").startsWith("custom:leptos-"))],
          sessionDefaultSettings: { ...session, model: mine[0]?.id ?? "", reasoningEffort: ["high", "medium", "low", "none"].includes(String(session.reasoningEffort)) ? session.reasoningEffort : "none" },
        }
      })
      return { command, args, env: {} }
    },
  },
  vibe: {
    name: "Mistral Vibe",
    install: "https://docs.mistral.ai/vibe (curl -LsSf https://mistral.ai/vibe/install.sh | sh)",
    start: (picked, command) => ({ command, args: picked.args, env: { LEPTOS_API_KEY: picked.key, VIBE_ACTIVE_MODEL: setUpVibe(picked) } }),
  },
  "vibe-desktop": {
    name: "Mistral Vibe Desktop",
    install: "https://docs.mistral.ai/vibe/code/desktop/linux (the AppImage, anywhere in your home folder, or on Ubuntu and Debian the .deb — or LEPTOS_VIBE_DESKTOP=<the AppImage>)",
    find: findVibeDesktop,
    start(picked, app) {
      if (!canRun(app)) {
        try {
          chmodSync(app, 0o755)
        } catch {
          stop(`can't run ${app} (chmod +x it)`)
        }
        tell(`Made ${app} runnable.`)
      }
      if (app !== SignIn.recall("vibe_desktop", picked.env)) {
        SignIn.remember({ vibe_desktop: app }, picked.env)
        tell(`Using ${app} (kept for next time).`)
      }
      // (it reads its settings when it starts: one that is open wouldn't have the models)
      if (isVibeOpen(app)) stop("Vibe Desktop is open already — quit it (from its menu, not just the window) and run this again, so it starts with your Leptos models")
      const alias = setUpVibe(picked)
      keepVibeKey(picked)
      // (an AppImage needs FUSE 2: without it, it runs unpacked)
      const isUnpacked = app.endsWith(".AppImage") && !spawnSync("ldconfig", ["-p"], { encoding: "utf8", env: picked.env }).stdout?.includes("libfuse.so.2")
      return {
        command: app, args: picked.args, env: { LEPTOS_API_KEY: picked.key, VIBE_ACTIVE_MODEL: alias, ...(isUnpacked && { APPIMAGE_EXTRACT_AND_RUN: "1" }) },
        alone: `Vibe Desktop is starting on ${picked.model.name} (sign in with your Mistral account if it asks; all the models you picked from Leptos are in its model list as leptos-…).`,
      }
    },
  },
  grok: {
    name: "Grok",
    install: "https://x.ai/cli (curl -fsSL https://x.ai/cli/install.sh | bash)",
    // (a folder of its own: ~/.grok isn't touched, and no xAI sign-in is needed)
    start({ url, key, model, models, env, args }, command) {
      const folder = ownFolder(env, "grok")
      const file = join(folder, "config.toml")
      const kept = withoutOurs(textOf(file)).trimEnd()
      const provider = `[model_providers.leptos]\nbase_url = ${quoted(`${url}/v1`)}\nenv_key = "LEPTOS_API_KEY"\napi_backend = "messages"\n`
      const entries = models.map((one) => {
        const answer = one.context ? Math.min(32_000, Math.floor(one.context / 2)) : 32_000
        return `\n[model.${quoted(`leptos/${one.id}`)}]\nmodel = ${quoted(one.id)}\nmodel_provider = "leptos"\nname = ${quoted(one.name)}\nvision = ${one.sees}\nmax_completion_tokens = ${answer}\n${one.context ? `context_window = ${one.context}\n` : ""}`
      })
      replacePrivately(file, `${kept ? `${kept}\n\n` : ""}${provider}${entries.join("")}`)
      const id = `leptos/${model.id}`
      return {
        command, args: ["-m", id, ...args],
        env: { GROK_HOME: folder, LEPTOS_API_KEY: key, GROK_DISABLE_AUTOUPDATER: "1", GROK_CONFIG: JSON.stringify({ models: { default: id, session_summary: id, hidden_models: ["grok-*"] } }) },
      }
    },
  },
}
// what somebody set there stays, and so do their comments; the tables of Leptos are written again
function withoutOurs(toml: string) {
  let isOurs = false
  return toml
    .split("\n")
    .filter((line) => {
      if (/^[ \t]*\[/.test(line)) isOurs = /^[ \t]*\[(?:model_providers\.leptos|model\.["']leptos\/)/.test(line)
      return !isOurs || /^[ \t]*#/.test(line)
    })
    .join("\n")
}

const canRun = (file: string) => {
  try {
    accessSync(file, constants.X_OK)
    return statSync(file).isFile()
  } catch {
    return false
  }
}
const which = (name: string, env: Env) => (env.PATH ?? "").split(delimiter).filter(isAbsolute).map((folder) => join(folder, name)).find(canRun)
const findApp = (id: string, env: Env, quick: boolean) => (APPS[id]!.find ? APPS[id]!.find!(env, quick) : which(id, env))

/* ── what was asked, and what has to be asked ── */
function read(args: readonly string[]) {
  const rest = [...args]
  const asked = { app: "", model: "", yes: false }
  while (rest.length) {
    const one = rest[0]!
    if (one === "--model" || one === "-m") {
      if (!rest[1] || rest[1].startsWith("-")) stop(`--model needs a model, like --model <name> ${MODEL_HELP}`)
      asked.model = rest.splice(0, 2)[1]!
    } else if (one.startsWith("--model=")) {
      asked.model = rest.shift()!.slice("--model=".length) || stop(`--model needs a model, like --model=<name> ${MODEL_HELP}`)
    } else if (one === "--yes" || one === "-y") {
      asked.yes = true
      rest.shift()
    } else if (one === "--") {
      rest.shift()
      break
    } else if (one.startsWith("-") || asked.app) break
    else asked.app = rest.shift()!
  }
  return { ...asked, rest }
}

async function modelsOf({ url, key }: SignIn.Account): Promise<readonly Model[]> {
  const answer = await fetch(`${url}/v1/models?format=text`, { headers: { Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(ASK_MS) }).catch(() => undefined)
  if (!answer?.ok) return stop(`couldn't list the models at ${url}`)
  // (a line each: id, name, where, tools|chat, window, think, vision, and "-" for nothing)
  return (await answer.text()).split("\n").filter(Boolean).map((line) => {
    const [id = "", name = id, , , context = "", thinks, sees] = line.split("\t")
    return { id, name, context: /^\d+$/.test(context) ? Number(context) : 0, thinks: thinks === "think", sees: sees === "vision" }
  })
}
function known(models: readonly Model[], wanted: string) {
  const exact = models.find(({ id }) => id === wanted || id === `${wanted}:latest`)
  if (exact) return exact
  const called = models.filter(({ name }) => name === wanted)
  if (called.length > 1) return stop(`more models are called "${wanted}", pick one by its id: ${called.map(({ id }) => id).join(" ")}`)
  return called[0] ?? stop(`no model called "${wanted}" ${MODEL_HELP}`)
}

// (read from the terminal itself: nothing of this program keeps listening to what is typed to the app after it)
function answerTo(question: string) {
  const terminal = (() => {
    try {
      return openSync("/dev/tty", "r")
    } catch {
      return stop("there is no terminal to ask in: name the app and the model, like leptos launch claude --model <name>")
    }
  })()
  process.stderr.write(question)
  try {
    const bytes = Buffer.alloc(1024)
    return bytes.toString("utf8", 0, readSync(terminal, bytes)).trim()
  } finally {
    closeSync(terminal)
  }
}
function pick<Row extends { readonly id: string; readonly shown: string }>(what: string, rows: readonly Row[], last: string) {
  rows.forEach(({ shown }, i) => tell(`${String(i + 1).padStart(3)}) ${shown}`))
  const usual = Math.max(0, rows.findIndex(({ id }) => id === last)) + 1
  const typed = answerTo(`${what} [${usual}]: `) || String(usual)
  return (/^\d+$/.test(typed) ? rows[Number(typed) - 1] : undefined) ?? stop("pick a number from the list")
}
const pickApp = (last: string, env: Env) =>
  pick("App", Object.entries(APPS).map(([id, { name }]) => ({ id, shown: `${id.padEnd(12)} ${name}${findApp(id, env, true) ? "" : " · not installed"}` })), last).id
const pickModel = (models: readonly Model[], last: string) =>
  models.length ? pick("Model", models.map((model) => ({ ...model, shown: model.name })), last) : stop("no models to pick from — ask the admin for one")

/* ── running it: this program only waits, and ends the way the app did ── */
const SIGNALS: readonly NodeJS.Signals[] = ["SIGINT", "SIGQUIT", "SIGTERM", "SIGHUP"]
function run({ command, args, env, alone }: Start, base: Env) {
  if (alone) {
    spawn(command, args, { env: { ...base, ...env }, stdio: "ignore", detached: true }).unref()
    tell(alone)
    return 0
  }
  return new Promise<number>((resolve, reject) => {
    const app = spawn(command, args, { env: { ...base, ...env }, stdio: "inherit" })
    // (the terminal gives ctrl+c to the app itself; the others come from elsewhere, for this program only)
    const pass = SIGNALS.map((signal) => [signal, () => void (["SIGTERM", "SIGHUP"].includes(signal) && app.kill(signal))] as const)
    pass.forEach(([signal, on]) => process.on(signal, on))
    app.once("error", reject)
    app.once("close", (code, signal) => {
      pass.forEach(([name, on]) => process.off(name, on))
      resolve(code ?? 128 + ({ SIGINT: 2, SIGQUIT: 3, SIGKILL: 9, SIGTERM: 15, SIGHUP: 1 }[signal as string] ?? 1))
    })
  })
}

/** `leptos launch [app] [--model <name>] [--yes] [-- <the app's own arguments>]` → its exit code */
export async function launch(args: readonly string[], env: Env = process.env): Promise<number> {
  try {
    const asked = read(args)
    if (process.platform === "win32") stop("the other coding agents can't be started from Leptos on Windows yet. In WSL they can, with the line for Linux")
    const account = SignIn.account(env) ?? stop("sign in first: leptos login <the address of your Leptos>")
    const lastApp = SignIn.recall("app", env)
    const id = asked.app || (asked.yes && Object.hasOwn(APPS, lastApp) && lastApp) || pickApp(lastApp, env)
    const app = Object.hasOwn(APPS, id) ? APPS[id]! : stop(`no app "${id}" — one of: ${Object.keys(APPS).join(" ")}`)
    const models = await modelsOf(account)
    const last = SignIn.recall("model", env)
    const model = asked.model ? known(models, asked.model) : ((asked.yes && models.find((one) => one.id === last)) || pickModel(models, last))
    SignIn.remember({ model: model.id, app: id }, env)
    const found = findApp(id, env, false) ?? stop(`${app.name} isn't installed — ${app.install}`)
    tell(`${app.name} on ${model.name} at ${account.url}`)
    return await run(app.start({ ...account, model, models, env, args: asked.rest }, found), env)
  } catch (e) {
    if (!(e instanceof Stop)) throw e
    tell(`leptos: ${e.message}`)
    return 1
  }
}
