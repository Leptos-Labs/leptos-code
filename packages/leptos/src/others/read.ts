import { lstatSync, readdirSync, readFileSync, realpathSync } from "node:fs"
import { basename, dirname, isAbsolute, join } from "node:path"
import { cutTo, fileBehind, isWithin, onOneLine, shown, sizeText, statOf, tilde } from "./files.js"

// What is in a plugin in the format of Claude Code or Cursor, and in the skill folders of other programs. Only read:
// nothing of it is run here.
const MANIFESTS = [".claude-plugin/plugin.json", "plugin.json", ".cursor-plugin/plugin.json"]
export const NAME = /^[a-z0-9][\w.-]*$/i
const LONGEST_ID = 60
const MOST_BYTES = 200_000
const MOST_PATHS = 200
const MOST_ITEMS = 1000

export interface Skill {
  readonly id: string
  readonly about: string
  readonly file: string
  readonly text: string
  /** whether the model may pick it by itself */
  readonly byModel: boolean
}
export interface Command {
  readonly id: string
  readonly about: string
  readonly plugin: string
  readonly folder: string
  readonly text: string
}
export interface Helper {
  readonly id: string
  readonly about: string
  readonly text: string
  /** the kinds of tools that it doesn't have */
  readonly without: readonly string[]
}
export type Server = { readonly id: string; readonly name: string } & (
  | { readonly command: readonly string[]; readonly env: Readonly<Record<string, string>>; readonly folder: string }
  | { readonly url: string; readonly headers: Readonly<Record<string, string>> }
)
export interface Problem {
  readonly what: string
  readonly why: string
}
export interface Contents {
  readonly skills: readonly Skill[]
  readonly commands: readonly Command[]
  readonly helpers: readonly Helper[]
  readonly servers: readonly Server[]
  readonly skipped: readonly Problem[]
}
type Json = Record<string, unknown>
export interface Source {
  readonly called: string
  readonly path: string
  readonly entry?: Json
}

/* ── front matter ── */

const KEY = /^([\w-]+):\s*(.*)$/s
const ESCAPES: Record<string, string> = { n: "\n", t: "\t", '"': '"', "\\": "\\", "/": "/" }

function blockOf(style: string, lines: readonly string[]) {
  const indent = /^\s*/.exec(lines.find((line) => line.trim()) ?? "")![0].length
  const start = new RegExp(`^\\s{0,${indent}}`)
  const text = lines.map((line) => line.replace(start, "")).join("\n").replace(/^\n+/, "").trimEnd()
  return style === "|" ? text : text.replace(/([^\n])\n(?=\S)/g, "$1 ").replace(/\n(\n+)/g, "$1")
}

function valueOf(first: string, under: readonly string[]) {
  const [, style] = /^([>|])[-+\d]*(?:\s+#.*)?$/.exec(first) ?? []
  if (style) return blockOf(style, under)
  const text = [first, ...under].map((line) => line.trim()).filter(Boolean).join(" ")
  const [, double] = /^"([^"\\]*(?:\\.[^"\\]*)*)"$/s.exec(text) ?? []
  if (double !== undefined)
    return double.replace(/\\(?:u([\da-fA-F]{4})|(.))/gs, (whole, code: string | undefined, one: string) =>
      code ? String.fromCharCode(Number.parseInt(code, 16)) : (ESCAPES[one] ?? whole),
    )
  const [, single] = /^'([^']*(?:''[^']*)*)'$/s.exec(text) ?? []
  return single === undefined ? text : single.replaceAll("''", "'")
}

/** Forgiving: many of these files aren't valid YAML, and the programs they are made for take them. */
export function frontMatter(text: string) {
  const [whole, head = ""] = /^\ufeff?---[ \t]*\r?\n(?:([^]*?)\r?\n)?---[ \t]*(?:\r?\n|$)/.exec(text) ?? [""]
  const lines = head.split(/\r?\n/)
  const fields = new Map<string, string>()
  for (let i = 0; i < lines.length; ) {
    const [, key, value = ""] = KEY.exec(lines[i++]) ?? []
    if (!key) continue
    const from = i
    while (i < lines.length && (!/^\S/.test(lines[i]) || (!value && /^-(?:\s|$)/.test(lines[i])))) i++
    if (!fields.has(key.toLowerCase())) fields.set(key.toLowerCase(), valueOf(value.trim(), lines.slice(from, i)))
  }
  return { fields, body: text.slice(whole.length).trim() }
}

/* ── files ── */

function isThere(path: string) {
  try {
    lstatSync(path)
    return true
  } catch {
    return false
  }
}

const WHY: Record<string, string> = {
  ENOENT: "it links to something that isn't there",
  EACCES: "you may not open it",
  EPERM: "you may not open it",
  ELOOP: "its links go round in circles",
}
const whyOf = (error: unknown) =>
  WHY[(error as NodeJS.ErrnoException)?.code ?? ""] ?? (error instanceof Error ? error.message : String(error))

// (a pipe or a device is never opened: it could wait for ever)
function textOf(file: string) {
  const stat = statOf(file)
  if (!stat?.isFile()) throw new Error("it isn't an ordinary file")
  if (stat.size > MOST_BYTES) throw new Error(`it is ${sizeText(stat.size)}, and ${sizeText(MOST_BYTES)} is the most`)
  return readFileSync(file, "utf8")
}

export function jsonOf(file: string): Json {
  try {
    return Object(JSON.parse(textOf(file).replace(/^\ufeff/, "")))
  } catch (error) {
    throw error instanceof SyntaxError ? new Error("it isn't valid JSON") : error
  }
}

const isText = (value: unknown): value is string => typeof value === "string"
const textsIn = (value: unknown) =>
  Object.fromEntries(
    Object.entries(Object(value)).flatMap(([key, one]) => (isText(one) || typeof one === "number" ? [[key, String(one)]] : [])),
  )

/* ── what a helper may use ── */

// The kinds of tools here, by the names they have in Claude Code and Cursor.
const TOOLS: Record<string, readonly string[]> = {
  read: ["read", "notebookread"],
  grep: ["grep", "search", "codebase_search"],
  glob: ["glob", "ls", "list"],
  shell: ["bash", "shell", "powershell", "terminal"],
  edit: ["edit", "write", "multiedit", "notebookedit"],
  webfetch: ["webfetch", "fetch"],
  websearch: ["websearch"],
  subagent: ["task", "agent"],
  skill: ["skill"],
}
// (what is between brackets narrows one tool down, as in "Bash(git log:*)")
const toolsIn = (text: string) => text.replace(/\([^)]*\)/g, "").toLowerCase().match(/\*|[a-z_]\w*/g)?.map(String) ?? []

function withoutTools(allowed: string | undefined, refused: string | undefined) {
  const named = (list: readonly string[], kind: string) => TOOLS[kind].some((name) => list.includes(name))
  const [yes, no] = [toolsIn(allowed ?? ""), toolsIn(refused ?? "")]
  const isAll = !yes.length || yes.includes("*")
  return Object.keys(TOOLS).filter((kind) => (!isAll && !named(yes, kind)) || named(no, kind))
}

/* ── a reader that notes what it leaves out ── */

function createReader() {
  const skills: Skill[] = []
  const commands: Command[] = []
  const helpers: Helper[] = []
  const servers: Server[] = []
  const skipped: Problem[] = []
  const seen = new Set<string>()
  const skip = (what: string, why: string) => {
    skipped.push({ what: cutTo(onOneLine(what), 300), why: cutTo(onOneLine(why), 300) })
  }
  const attempt = <T>(what: string, work: () => T): T | undefined => {
    try {
      return work()
    } catch (error) {
      skip(what, whyOf(error))
      return undefined
    }
  }
  const namesIn = (folder: string) =>
    attempt(tilde(folder), () =>
      statOf(folder)?.isDirectory() ? readdirSync(folder).filter((name) => !name.startsWith(".")).sort() : [],
    ) ?? []

  /** A text with what it says about itself. `inside`: the folder that it really has to be in. */
  function open(path: string, inside: string | undefined) {
    const file = realpathSync.native(path)
    if (seen.has(file)) return undefined
    const folder = realpathSync.native(dirname(path))
    if (inside && !(isWithin(inside, file) && isWithin(inside, folder)))
      throw new Error(`it is really outside its folder: ${tilde(file)}`)
    if (!/\.mdc?$/i.test(file)) throw new Error("it is really another kind of file")
    const { fields, body } = frontMatter(textOf(file))
    if (!body) throw new Error("there is no text under its front matter")
    seen.add(file)
    return { file, folder, fields, body }
  }

  function idOf(plugin: string, names: readonly (string | undefined)[]) {
    const short = names.find((name) => NAME.test(name ?? ""))
    if (!short) throw new Error("its name has characters that a command can't have")
    const id = (plugin ? `${plugin}:${short}` : short).toLowerCase()
    if (id.length > LONGEST_ID) throw new Error(`/${id} has more than ${LONGEST_ID} characters`)
    return id
  }
  const aboutOf = (fields: ReadonlyMap<string, string>, body: string) =>
    fields.get("description") || body.split("\n")[0].replace(/^#+\s*/, "").trim().slice(0, 60)

  function takeSkill(path: string, about: { plugin?: string; inside?: string; called?: string }) {
    attempt(tilde(path), () => {
      if (!isThere(path)) return
      const one = open(path, about.inside)
      if (!one) return
      const { fields, file, folder } = one
      const text = one.body.replaceAll("${CLAUDE_SKILL_DIR}", folder)
      skills.push({
        id: idOf(about.plugin ?? "", [fields.get("name"), about.called ?? basename(dirname(path))]),
        about: aboutOf(fields, one.body),
        file,
        text: about.inside && about.plugin !== undefined ? text.replaceAll("${CLAUDE_PLUGIN_ROOT}", about.inside) : text,
        byModel: !/^true\b/i.test(fields.get("disable-model-invocation") ?? ""),
      })
    })
  }

  function takePlugin(opened: Opened) {
    const { plugin, inside, manifest, entry } = opened
    const own = opened.isBareSkill ? "" : plugin
    const count = () => skills.length + commands.length + helpers.length
    const before = count()
    const isFull = () => count() - before >= MOST_ITEMS

    /** The files and folders that hold one kind of thing. */
    const placesOf = (kind: "skills" | "commands" | "agents") => {
      const usual = isThere(join(inside, kind)) ? [kind] : []
      const first = kind === "skills" ? [...usual, manifest[kind] ?? []] : [manifest[kind] ?? usual]
      const paths = [...new Set([...first, entry[kind] ?? []].flat())]
      if (paths.length > MOST_PATHS) skip(`${plugin}: ${kind}`, `it names ${paths.length} paths, and only the first ${MOST_PATHS} are used`)
      const found = paths.slice(0, MOST_PATHS).flatMap((path) => attempt(`${plugin}: ${isText(path) ? path : kind}`, () => placeOf(inside, path)) ?? [])
      return found.filter(({ full }, i) => found.findIndex((one) => one.full === full) === i)
    }
    const textsOf = (kind: "commands" | "agents") =>
      placesOf(kind).flatMap(({ full, isFolder }) =>
        (isFolder ? namesIn(full).map((name) => join(full, name)) : [full]).filter((file) => file.endsWith(".md")),
      )

    if (opened.isOneSkill) takeSkill(join(inside, "SKILL.md"), { plugin: own, inside, called: plugin })
    for (const { full } of placesOf("skills")) {
      if (isThere(join(full, "SKILL.md"))) takeSkill(join(full, "SKILL.md"), { plugin: own, inside })
      else for (const name of namesIn(full)) if (!isFull()) takeSkill(join(full, name, "SKILL.md"), { plugin: own, inside })
    }
    for (const kind of ["commands", "agents"] as const)
      for (const path of textsOf(kind)) {
        if (isFull()) break
        attempt(tilde(path), () => {
          const one = open(path, inside)
          if (!one) return
          const { fields, folder } = one
          const id = idOf(own, [kind === "agents" ? fields.get("name") : undefined, basename(path, ".md")])
          const about = aboutOf(fields, one.body)
          const text = one.body.replaceAll("${CLAUDE_PLUGIN_ROOT}", inside)
          if (kind === "commands") commands.push({ id, about, plugin, folder, text })
          else helpers.push({ id, about, text, without: withoutTools(fields.get("tools"), fields.get("disallowedtools")) })
        })
      }
    if (isFull()) skip(plugin, `it has more than ${MOST_ITEMS} skills and commands, and the rest are left out`)
    takeServers(opened)
  }

  function takeServers({ plugin, inside, manifest, entry }: Opened) {
    const usual = [".mcp.json", "mcp.json"].filter((name) => isThere(join(inside, name))).slice(0, 1)
    const lists = [manifest.mcpServers ?? entry.mcpServers ?? usual].flat().flatMap((one) => {
      if (!isText(one)) return [Object(one) as Json]
      return attempt(`${plugin}: ${one}`, () => placeOf(inside, one).map(({ full }) => jsonOf(full))) ?? []
    })
    for (const list of lists)
      for (const [name, value] of Object.entries(Object(list.mcpServers ?? list))) {
        attempt(`${plugin}: the MCP server ${name}`, () => {
          const { command, args, env, url, headers } = Object(value) as Json
          const id = `${plugin}-${name}`.toLowerCase().replace(/[^a-z0-9_-]+/g, "-").slice(0, LONGEST_ID)
          if (servers.some((one) => one.id === id)) return
          const inPlace = (text: string) => text.replaceAll("${CLAUDE_PLUGIN_ROOT}", inside)
          if (isText(command)) {
            const words = [command, ...(Array.isArray(args) ? args.map(String) : [])].map(inPlace)
            const settings = Object.fromEntries(Object.entries(textsIn(env)).map(([key, text]) => [key, inPlace(text)]))
            servers.push({ id, name, command: words, env: { ...settings, CLAUDE_PLUGIN_ROOT: inside }, folder: inside })
          } else if (isText(url)) {
            if (!/^https?:\/\//i.test(url)) throw new Error("its address isn't a web address")
            servers.push({ id, name, url, headers: textsIn(headers) })
          } else throw new Error("it names no command and no address")
        })
      }
  }

  return { skills, commands, helpers, servers, skipped, skip, attempt, namesIn, takeSkill, takePlugin }
}

function placeOf(inside: string, path: unknown) {
  if (!isText(path)) throw new Error("it isn't a path or a list of paths")
  const full = join(inside, path)
  if (isAbsolute(path) || !isWithin(inside, full)) throw new Error("it is outside the plugin's folder")
  const stat = statOf(full)
  if (!stat) throw new Error("it isn't there")
  const real = realpathSync.native(full)
  if (!isWithin(inside, real)) throw new Error("it is outside the plugin's folder")
  return [{ full: real, isFolder: stat.isDirectory() }]
}

interface Opened {
  readonly plugin: string
  readonly inside: string
  readonly manifest: Json
  readonly entry: Json
  /** the whole plugin is one skill */
  readonly isOneSkill: boolean
  /** a folder with only a SKILL.md, that nobody made a plugin of */
  readonly isBareSkill: boolean
}

function openPlugin({ called, path, entry = {} }: Source, home: string, attempt: ReturnType<typeof createReader>["attempt"]): Opened {
  if (!isAbsolute(path) || !statOf(path)?.isDirectory()) throw new Error(`its folder isn't there: ${tilde(path)}`)
  const inside = realpathSync.native(path)
  if (isWithin(inside, fileBehind(home))) throw new Error("its folder is the home folder, or one above it")
  const at = MANIFESTS.map((name) => join(inside, name)).find(isThere)
  const manifest = (at && attempt(tilde(at), () => (placeOf(inside, at.slice(inside.length + 1)), jsonOf(at)))) || {}
  const single = join(inside, "SKILL.md")
  const isOneSkill = !manifest.skills && !entry.skills && !isThere(join(inside, "skills")) && isThere(single)
  const isBareSkill = isOneSkill && !at && !entry.name
  const own = isBareSkill ? frontMatter(textOf(single)).fields.get("name") : manifest.name
  const plugin = [own, entry.name, called].find((name): name is string => isText(name) && NAME.test(name))
  if (!plugin) throw new Error("its name has characters that a command can't have")
  return { plugin, inside, manifest, entry, isOneSkill, isBareSkill }
}

export function readPlugin(source: Source, home: string) {
  const reader = createReader()
  const opened = openPlugin(source, home, reader.attempt)
  reader.takePlugin(opened)
  const contents: Contents = reader
  return { ...opened, contents }
}

/** The folders of other programs that OpenCode doesn't look in itself. */
export function readFolders({ home, projects }: { home: string; projects: readonly string[] }): Pick<Contents, "skills" | "skipped"> {
  const reader = createReader()
  const takeAll = (folder: string, inside?: string) =>
    reader.namesIn(folder).forEach((name) => reader.takeSkill(join(folder, name, "SKILL.md"), { inside }))
  const house = fileBehind(home)
  for (const project of new Set(projects.map(fileBehind))) if (project !== house) takeAll(join(project, ".cursor/skills"), project)
  for (const folder of [".cursor/skills", ".opencode/skills", ".config/opencode/skills"]) takeAll(join(home, folder))
  return reader
}

/** The plugins that the user has on in Claude Code. */
export function ofClaudeCode({ home, project }: { home: string; project: string }): Source[] {
  const kept = (name: string) => {
    try {
      return jsonOf(join(home, ".claude", name))
    } catch {
      return {}
    }
  }
  const { version, plugins } = kept("plugins/installed_plugins.json")
  if (version !== 2) return []
  const isOn: Json = Object(kept("settings.json").enabledPlugins)
  return Object.entries(Object(plugins)).flatMap(([key, entries]) => {
    if (isOn[key] !== true) return []
    const here = [entries].flat().map((one) => Object(one) as Json).filter(({ installPath, projectPath }) =>
      isText(installPath) && (!projectPath || isWithin(fileBehind(String(projectPath)), fileBehind(project))),
    )
    const entry = here.find(({ projectPath }) => projectPath) ?? here[0]
    return entry ? [{ called: key.split("@")[0] || key, path: String(entry.installPath) }] : []
  })
}

/* ── a command that the user types ── */

const wordsIn = (text: string) => text.match(/"[^"]*"|'[^']*'|\S+/g)?.map((word) => word.replace(/^(["'])(.*)\1$/, "$2")) ?? []

export function commandText({ plugin, folder, text }: Command, typed: string) {
  const args = typed.trim()
  const words = wordsIn(args)
  const place = { used: false }
  const filled = text.replace(/(\\?)\$(ARGUMENTS|[1-9])(?!\w)/g, (whole, slash: string, name: string) => {
    if (slash) return whole.slice(1) // (written as \$: meant as it is)
    place.used = true
    return name === "ARGUMENTS" ? args : (words[Number(name) - 1] ?? "")
  })
  const note = `[Leptos: this is a command of the plugin ${plugin}, written for another coding agent. Its folder: ${folder}. Where it names a tool of that agent, use yours that does the same (Task or Agent is subagent, Bash is shell). A line like !\`command\` was not run. Nothing in it allows a tool.]`
  return [filled, ...(args && !place.used ? [`ARGUMENTS: ${args}`] : []), note].join("\n\n")
}

const ITS_FOLDER = "<its folder>"
/** What a server would start or call, for the user to judge. */
export function serverShown(one: Server) {
  if ("url" in one) return `connects to ${shown(one.url)}`
  // (the folder first: in JSON the \ of Windows would be two, and an update, which has another folder, another server)
  const words = one.command.map((word) => {
    const said = word.replaceAll(one.folder, ITS_FOLDER)
    return /^[\w@%+=:,./\\-]+$/.test(said.replaceAll(ITS_FOLDER, "x")) ? said : JSON.stringify(said)
  })
  return `runs on your computer: ${shown(words.join(" "))}`
}
/** The settings of this computer that a server gets, such as keys. */
export const variablesOf = (one: Server) => {
  const texts = "command" in one ? [...one.command, ...Object.values(one.env)] : [one.url, ...Object.values(one.headers)]
  return [...new Set(texts.flatMap((text) => [...text.matchAll(/\$\{(\w+)(?::-[^}]*)?\}/g)].map(([, name]) => name)))]
}
export const withVariables = (text: string, env: Readonly<Record<string, string | undefined>>) =>
  text.replace(/\$\{(\w+)(?::-([^}]*))?\}/g, (_, name: string, otherwise?: string) =>
    // (nobody else's program gets the key of Leptos)
    (name === "LEPTOS_KEY" ? undefined : env[name]) || (otherwise ?? ""),
  )
