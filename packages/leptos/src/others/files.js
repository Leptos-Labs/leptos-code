import { chmodSync, mkdirSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs"
import { homedir } from "node:os"
import { dirname, isAbsolute, relative, sep } from "node:path"

const SEQUENCES = /\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\)?|[@-Z\\-_])/g
const CONTROL = /[\0-\x08\x0b-\x1f\x7f-\x9f]/g
// What could make a line read as something else than it is.
const HIDDEN = /(?!\ufe0f)[\p{Default_Ignorable_Code_Point}\p{Bidi_Control}\u2028\u2029]/gu
const escaped = (c) => {
  const code = c.codePointAt(0).toString(16).padStart(4, "0")
  return code.length > 4 ? `\\u{${code}}` : `\\u${code}`
}
const asHex = (c) => `\\x${c.charCodeAt(0).toString(16).padStart(2, "0")}`

export const plain = (text) => String(text).replace(SEQUENCES, "").replace(CONTROL, "").replace(HIDDEN, escaped)
/** For a person to judge: what a terminal would hide or act on is written out. */
export const shown = (text) => String(text).replace(CONTROL, asHex).replace(HIDDEN, escaped)
export const onOneLine = (text) => shown(String(text).replace(/\s+/g, " ").trim())
export const cutTo = (text, most) =>
  text.length > most ? `${text.slice(0, most - 1).replace(/[\ud800-\udbff]$/, "").trimEnd()}…` : text

export const sizeText = (bytes) =>
  bytes < 1000 ? `${bytes} bytes` : bytes < 1e6 ? `${Math.round(bytes / 1e3)} kB` : `${(bytes / 1e6).toFixed(1)} MB`

export function statOf(path) {
  try {
    return statSync(path)
  } catch (e) {
    if (e.code === "ENOENT" || e.code === "ENOTDIR") return null
    throw e
  }
}

export function isWithin(folder, path) {
  const way = relative(folder, path)
  return way !== ".." && !way.startsWith(`..${sep}`) && !isAbsolute(way)
}

export const tilde = (path) => {
  const home = homedir()
  return path !== home && isWithin(home, path) ? `~${sep}${relative(home, path)}` : path
}

export function fileBehind(path) {
  try {
    return realpathSync.native(path)
  } catch {
    return path
  }
}

export function replaceFile(file, text) {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
  const next = `${file}.${process.pid}`
  try {
    writeFileSync(next, text, { mode: 0o600 })
    chmodSync(next, 0o600)
    renameSync(next, file)
  } finally {
    rmSync(next, { force: true })
  }
}
