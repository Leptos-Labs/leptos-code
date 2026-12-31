export * as Trust from "./trust.js"

import { Rpc } from "@opencode/plugin/rpc"
import { Schema } from "effect"
import { mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, statSync, writeFileSync } from "node:fs"
import { homedir } from "node:os"
import { dirname, join, resolve } from "node:path"

/**
 * A folder's own settings can start programs as soon as it is open: plugins, MCP servers, a shell, formatters. A
 * project that was only downloaded must not do that, so they count once the user said that the folder can be trusted.
 */
export const SETTINGS = [".opencode", "opencode.json", "opencode.jsonc"] as const

const io = Schema.toStandardSchemaV1
const Folder = Schema.Struct({ folder: Schema.String, settings: Schema.Array(Schema.String) })
export type Folder = typeof Folder.Type

export const Definition = Rpc.define({
  id: "leptos.trust",
  methods: {
    /** The folders from here up whose settings are left out. */
    leftOut: { input: io(Schema.Struct({})), output: io(Schema.Struct({ folders: Schema.Array(Folder) })) },
    /** For the user's own screen: from the next reload on their settings count. */
    trust: { input: io(Schema.Struct({ folders: Schema.Array(Schema.String) })), output: io(Schema.Struct({})) },
  },
  events: {},
})

const fileIn = (data: string) => join(data, "trusted.json")
const real = (path: string) => {
  try {
    // (native: on Windows and on a Mac c:\Repo and C:\repo are one folder)
    return realpathSync.native(path)
  } catch {
    return resolve(path)
  }
}
const read = (data: string): string[] => {
  try {
    const { folders } = JSON.parse(readFileSync(fileIn(data), "utf8"))
    return Array.isArray(folders) ? folders.filter((one) => typeof one === "string") : []
  } catch {
    return []
  }
}

let isTest = false
/** For the tests of what settings do. */
export const trustAllInTests = () => void (isTest = true)

/** Exactly this folder: what is cloned into a trusted one has to be trusted by itself. The home folder is the user's own. */
export function has(data: string, folder: string, home = homedir()) {
  const place = real(folder)
  return isTest || place === real(home) || read(data).includes(place)
}

export function add(data: string, folders: readonly string[]) {
  mkdirSync(data, { recursive: true, mode: 0o700 })
  const known = [...new Set([...read(data), ...folders.map(real)])]
  const next = `${fileIn(data)}.${process.pid}`
  writeFileSync(next, JSON.stringify({ folders: known }, null, 2), { mode: 0o600 })
  renameSync(next, fileIn(data))
}

const isSetting = (path: string) => {
  try {
    return !statSync(path).isDirectory() || readdirSync(path).length > 0
  } catch {
    return false
  }
}
const upFrom = (folder: string): string[] => (dirname(folder) === folder ? [folder] : [folder, ...upFrom(dirname(folder))])

/** What the settings of a session in `start` would be, and aren't. */
export const leftOut = (data: string, start: string, home?: string): Folder[] =>
  upFrom(real(start)).flatMap((folder) => {
    const settings = SETTINGS.filter((name) => isSetting(join(folder, name)))
    return settings.length && !has(data, folder, home) ? [{ folder, settings }] : []
  })
