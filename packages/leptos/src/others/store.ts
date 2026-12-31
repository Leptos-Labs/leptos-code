import { createHash, randomBytes } from "node:crypto"
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, utimesSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { findPlugin, unpack, whereIs, type Found, type Unpacked } from "./fetch.js"
import { cutTo, onOneLine, replaceFile, sizeText, tilde } from "./files.js"
import { jsonOf, ofClaudeCode, readFolders, readPlugin, serverShown, variablesOf, type Contents, type Server } from "./read.js"

// The plugins that the user added, each in a folder of its own: plugin.json tells where it came from, and names the
// folder of the version in use. "off" and "servers" are what the user switched.
const RECORD = "plugin.json"
const OFF = "off"
const SERVERS = "servers"
const NAME = /^[a-z0-9][\w.-]{0,59}$/i
const VERSION = /^[\w-]+$/
const INSIDE = /^skills\/[a-z0-9][\w.-]*$/i
const HOUR = 3600e3
const LONGEST_MS = 5 * 60e3

interface Record {
  readonly v: 1
  readonly name: string
  readonly asked: string
  readonly from: string
  readonly commit: string
  readonly digest: string
  readonly version: string
  readonly inside?: string
  readonly entry: { readonly [key: string]: unknown }
}
export interface Added {
  readonly name: string
  readonly from: string
  readonly isOn: boolean
  /** added here, so it can be updated and removed here */
  readonly isOwn: boolean
  readonly wrong: string
  readonly contents: Contents
  /** the servers that may start */
  readonly usesServers: boolean
}
export interface Prepared {
  readonly name: string
  readonly lines: readonly string[]
  readonly keep: () => void
  readonly drop: () => void
}

const EMPTY: Contents = { skills: [], commands: [], helpers: [], servers: [], skipped: [] }
const idOf = (name: string) => name.toLowerCase()
const plural = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`
const oneShortLine = (text: string, most = 300) => cutTo(onOneLine(text), most)
// (a problem names the file by its place in the plugin)
const inPlugin = (what: string) => what.split(/[\\/]files[\\/]/).at(-1)
const says = (error: unknown) => (error instanceof Error ? error.message : String(error))
const namesIn = (folder: string) => {
  try {
    return readdirSync(folder)
  } catch {
    return []
  }
}
const printOf = (servers: readonly Server[]) => createHash("sha256").update(JSON.stringify(servers.map((one) => [one.id, serverShown(one), "env" in one ? { ...one.env, CLAUDE_PLUGIN_ROOT: "" } : one.headers]))).digest("hex")

function notUsed(folder: string, manifest: object, entry: object) {
  const has = (...paths: string[]) => paths.some((path) => existsSync(join(folder, path)))
  const names = (key: string) => key in manifest || key in entry
  const needs = () => {
    try {
      return Object.keys(Object(jsonOf(join(folder, "package.json")).dependencies)).length > 0
    } catch {
      return false
    }
  }
  return [
    (has("hooks/hooks.json", "hooks.json") || names("hooks")) && "its hooks, which are commands that start by themselves. Leptos Code never runs those",
    (has(".lsp.json") || names("lspServers")) && "its language servers",
    has("rules") && "its rules for Cursor",
    needs() && "the npm packages it needs. Leptos Code doesn't install them, so its scripts may fail",
    has(".gitmodules") && "its git submodules, which are other repositories it needs. Leptos Code doesn't fetch them",
  ].filter((one): one is string => Boolean(one))
}

const MOST_SHOWN = 8
const MOST_PROBLEMS = 12
function listed(problems: readonly string[]) {
  const more = problems.length - MOST_PROBLEMS
  return [...problems.slice(0, MOST_PROBLEMS).map((one) => `- ${oneShortLine(one, 400)}`), ...(more > 0 ? [`- and ${more} more`] : [])]
}

type Staged = Prepared & { readonly record: Record }

function told(found: Found, got: Unpacked, read: ReturnType<typeof readPlugin>, record: Record, missing: readonly string[], before?: Record, staysOn = false) {
  const { manifest, contents } = read
  const { skills, commands, helpers, servers, skipped } = contents
  const [about, version, license] = [manifest.description, manifest.version, manifest.license].map((text) => (typeof text === "string" ? oneShortLine(text, 160) : ""))
  const typed = commands.map(({ id }) => `/${id}`)
  const some = (names: readonly string[]) => names.slice(0, MOST_SHOWN).join("  ") + (names.length > MOST_SHOWN ? `  and ${names.length - MOST_SHOWN} more` : "")
  const from = found.catalog ? ` (${["anthropic", "cursor"].includes(found.catalog) ? `the ${found.catalog} catalog` : `the catalog of ${oneShortLine(found.catalog)}`})` : ""
  const commit = found.place.commit ? "the one its catalog names" : "the newest now"
  const problems = [
    ...missing,
    ...skipped.map(({ what, why }) => `${inPlugin(what)}: ${why}`),
    ...(got.left.length ? [`${plural(got.left.length, "link")} or special files left out, because they lead out of the plugin or nowhere, or can't be made here: ${got.left.slice(0, 3).join(", ")}`] : []),
  ]
  return [
    [record.name, version, about].filter(Boolean).join(" · "),
    `From: ${oneShortLine(record.from)}${from}`,
    got.commit ? `Commit: ${got.commit} (${commit})` : "This is a copy of the folder.",
    ...(before?.commit && before.commit !== got.commit ? [`You have: ${before.commit}`] : []),
    `Size: ${plural(got.files, "file")}, ${sizeText(got.bytes)}${license && ` · license ${license}`}`,
    ...(skills.length ? [`Skills: ${some(skills.map(({ id }) => id))}`] : []),
    ...(typed.length ? [`Commands: ${some(typed)}`] : []),
    ...(helpers.length ? [`Helper agents: ${some(helpers.map(({ id }) => id))}`] : []),
    ...(servers.length ? [staysOn ? "MCP servers, which stay on:" : "MCP servers, off until you turn them on:", ...servers.map(serverLine)] : []),
    ...(problems.length ? ["Not used, or only in part:", ...listed(problems)] : []),
    "Nothing of it was run, and it gets no permissions. Its texts tell the model what to do, so add only plugins you trust.",
  ]
}

export function serverLine(one: Server) {
  const variables = variablesOf(one)
  return `- ${oneShortLine(one.name, 60)} ${cutTo(serverShown(one), 400)}${variables.length ? ` (it gets ${variables.join(", ")} from your environment)` : ""}`
}

async function limited<T>(signal: AbortSignal | undefined, work: (limit: AbortSignal) => Promise<T>) {
  const limit = AbortSignal.any([AbortSignal.timeout(LONGEST_MS), ...(signal ? [signal] : [])])
  try {
    return await work(limit)
  } catch (error) {
    if (signal?.aborted) throw new Error("stopped")
    throw limit.aborted ? new Error("it took more than 5 minutes, so it was stopped") : error
  }
}

export function createStore({ folder: root, home }: { folder: string; home: string }) {
  const folderOf = (name: string) => join(root, idOf(name))
  const damaged = (name: string) => new Error(`${tilde(join(folderOf(name), RECORD))} can't be read. Remove the plugin and add it again`)

  function recordOf(name: string): Record | undefined {
    const file = join(folderOf(name), RECORD)
    if (!existsSync(file)) return undefined
    const data = (() => {
      try {
        return JSON.parse(readFileSync(file, "utf8")) as Record
      } catch {
        throw damaged(name)
      }
    })()
    const texts = [data?.name, data?.asked, data?.from, data?.commit, data?.digest, data?.version]
    const fits = data?.v === 1 && texts.every((one) => typeof one === "string") && VERSION.test(data.version) && NAME.test(data.name)
    if (!fits || (data.inside !== undefined && !INSIDE.test(data.inside))) throw damaged(name)
    return { ...data, entry: Object(data.entry) }
  }

  const isOff = (name: string) => existsSync(join(folderOf(name), OFF))
  const usesServers = (name: string, servers: readonly Server[]) => {
    try {
      return servers.length > 0 && readFileSync(join(folderOf(name), SERVERS), "utf8") === printOf(servers)
    } catch {
      return false
    }
  }

  function added(): Added[] {
    return namesIn(root)
      .filter((id) => NAME.test(id) && id === idOf(id))
      .flatMap((id): Added[] => {
        const about = { name: id, from: "", isOn: false, isOwn: true, contents: EMPTY, usesServers: false }
        try {
          const record = recordOf(id)
          if (!record) return []
          const path = join(folderOf(id), record.version, record.inside ?? "")
          const { contents } = readPlugin({ called: record.name, path, entry: record.entry }, home)
          return [{ ...about, name: record.name, from: record.asked, isOn: !isOff(id), wrong: "", contents, usesServers: usesServers(id, contents.servers) }]
        } catch (error) {
          return [{ ...about, wrong: oneShortLine(says(error)) }]
        }
      })
  }

  /** All there is for a folder: what was added here first, then what is on in Claude Code. */
  function all(project: string): Added[] {
    const own = added()
    const theirs = ofClaudeCode({ home, project }).flatMap((one): Added[] => {
      try {
        const { plugin, contents } = readPlugin(one, home)
        if (own.some(({ name }) => idOf(name) === idOf(plugin))) return []
        return [{ name: plugin, from: "Claude Code", isOn: !isOff(plugin), isOwn: false, wrong: "", contents, usesServers: usesServers(plugin, contents.servers) }]
      } catch {
        return []
      }
    })
    return [...own, ...theirs]
  }

  const versionOf = (name: string) => {
    try {
      return recordOf(name)?.version
    } catch {
      return undefined
    }
  }
  function removeLeftovers() {
    const isOlder = (path: string, ms: number) => {
      try {
        return Date.now() - lstatSync(path).mtimeMs > ms
      } catch {
        return false
      }
    }
    for (const id of namesIn(root)) {
      const folder = join(root, id)
      if (/^\.(?:new|old)-/.test(id)) {
        if (isOlder(folder, HOUR)) rmSync(folder, { recursive: true, force: true })
        continue
      }
      const version = versionOf(id)
      const old = version ? namesIn(folder).filter((name) => ![RECORD, OFF, SERVERS, version].includes(name)) : []
      for (const name of old) if (isOlder(join(folder, name), 24 * HOUR)) rmSync(join(folder, name), { recursive: true, force: true })
    }
  }

  async function prepare(found: Found, signal: AbortSignal, before?: Record): Promise<Staged> {
    removeLeftovers()
    mkdirSync(root, { recursive: true, mode: 0o700 })
    const staged = join(root, `.new-${randomBytes(6).toString("hex")}`)
    const files = join(staged, "files")
    const drop = () => rmSync(staged, { recursive: true, force: true })
    try {
      mkdirSync(files, { recursive: true })
      const got = await unpack(found.place, files, signal)
      const entry = Object.fromEntries(["name", "skills", "commands", "agents", "mcpServers"].flatMap((key) => (found.entry[key] === undefined ? [] : [[key, found.entry[key]]])))
      const read = readPlugin({ called: found.called, path: files, entry }, home)
      if (!NAME.test(read.plugin)) throw new Error("its name is too long")
      const missing = notUsed(files, read.manifest, found.entry)
      const { skills, commands, helpers, servers, skipped } = read.contents
      if (![skills, commands, helpers, servers].some((list) => list.length)) {
        const why = [...skipped.map(({ what, why: reason }) => `${inPlugin(what)}: ${reason}`), ...missing]
        throw new Error([`there is nothing in ${read.plugin} that Leptos Code can use.`, ...listed(why)].join("\n"))
      }
      const inside = read.isBareSkill ? `skills/${read.plugin}` : undefined
      const record: Record = {
        v: 1,
        name: read.plugin,
        ...(inside && { inside }),
        asked: found.asked,
        from: whereIs(found.place),
        commit: got.commit,
        digest: got.digest,
        version: `${got.commit.slice(0, 12) || "folder"}-${randomBytes(4).toString("hex")}`,
        entry,
      }
      return { name: record.name, record, lines: told(found, got, read, record, missing, before, before !== undefined && usesServers(before.name, servers)), drop, keep: () => putInPlace(record, staged, before) }
    } catch (error) {
      drop()
      throw error
    }
  }

  function stagedFiles({ inside }: Record, staged: string) {
    if (!inside) return join(staged, "files")
    const whole = join(staged, "whole")
    mkdirSync(join(whole, "skills"), { recursive: true })
    renameSync(join(staged, "files"), join(whole, inside))
    return whole
  }

  function putInPlace(record: Record, staged: string, before: Record | undefined) {
    const folder = folderOf(record.name)
    try {
      if (!existsSync(staged)) throw new Error("you waited too long. Try again")
      if (recordOf(record.name)?.version !== before?.version) throw new Error(`${record.name} was changed meanwhile. Try again`)
      mkdirSync(folder, { recursive: true, mode: 0o700 })
      renameSync(stagedFiles(record, staged), join(folder, record.version))
      if (!before) for (const name of [OFF, SERVERS]) rmSync(join(folder, name), { force: true })
      replaceFile(join(folder, RECORD), `${JSON.stringify({ ...record, added: new Date().toISOString() }, null, 2)}\n`)
      // (a talk that uses the old version can go on with it for a day)
      if (before) utimesSync(join(folder, before.version), new Date(), new Date())
    } finally {
      rmSync(staged, { recursive: true, force: true })
    }
  }

  const known = (name: string, project: string) => {
    const wanted = idOf(name.split("@")[0])
    const one = all(project).find((other) => idOf(other.name) === wanted)
    if (!one) throw new Error(`there is no plugin called ${name}`)
    return one
  }

  return {
    all,
    folders: (projects: readonly string[]) => readFolders({ home, projects }),
    prepareAdd: (typed: string, { project, signal }: { project: string; signal?: AbortSignal }): Promise<Prepared> =>
      limited(signal, async (limit) => {
        const found = await findPlugin(typed, { root: project, signal: limit })
        const one = await prepare(found, limit)
        const old = added().find(({ name }) => idOf(name) === idOf(one.name))
        if (!old) return one
        one.drop()
        throw new Error(old.from === found.asked ? `${old.name} is here already. Update it to get a newer version` : `there is a plugin called ${old.name} already, from ${old.from}. Remove that one first`)
      }),
    /** Nothing when there is nothing newer. */
    prepareUpdate: (name: string, { signal }: { signal?: AbortSignal } = {}): Promise<Prepared | undefined> =>
      limited(signal, async (limit) => {
        const old = recordOf(name)
        if (!old) throw new Error(`${name} wasn't added here`)
        const found = await findPlugin(old.asked, { root: home, signal: limit })
        const one = await prepare(found, limit, old)
        if (one.record.name !== old.name) {
          one.drop()
          throw new Error(`${old.name} has a new name, ${one.record.name}. Remove ${old.name} and add ${one.record.name}`)
        }
        if (one.record.digest !== old.digest || JSON.stringify(one.record.entry) !== JSON.stringify(old.entry)) return one
        one.drop()
        return undefined
      }),
    remove(name: string, project: string) {
      const id = idOf(name.split("@")[0])
      if (!NAME.test(id) || !existsSync(join(folderOf(id), RECORD))) {
        const one = known(name, project)
        throw new Error(`${one.name} is from ${one.from}, so remove it there. You can turn it off here`)
      }
      const gone = join(root, `.old-${randomBytes(6).toString("hex")}`)
      renameSync(folderOf(id), gone)
      rmSync(gone, { recursive: true, force: true })
    },
    /** Whether a plugin is used, or whether its MCP servers may start. */
    change(name: string, what: "plugin" | "servers", on: boolean, project: string) {
      const one = known(name, project)
      if (!NAME.test(one.name)) throw new Error("its name is too long")
      const folder = folderOf(one.name)
      const file = join(folder, what === "plugin" ? OFF : SERVERS)
      const isWritten = what === "plugin" ? !on : on
      if (!isWritten) return rmSync(file, { force: true })
      mkdirSync(folder, { recursive: true, mode: 0o700 })
      // (the print: after an update with other servers, the user is asked again)
      writeFileSync(file, what === "plugin" ? "" : printOf(one.contents.servers), { mode: 0o600 })
    },
  }
}
export type Store = ReturnType<typeof createStore>
