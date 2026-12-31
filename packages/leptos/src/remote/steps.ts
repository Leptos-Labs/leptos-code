/** How a tool call and a question about one read on the website. */
import { homedir } from "node:os"
import { isAbsolute, relative, sep } from "node:path"

export interface Line {
  readonly text: string
  readonly kind: "" | "add" | "del" | "dim"
}
export interface Step {
  readonly label: string
  readonly lines: readonly Line[]
}
export interface Call {
  readonly name: string
  readonly input: unknown
  readonly metadata?: unknown
}
export interface Asked {
  readonly action: string
  readonly resources: readonly string[]
  readonly save?: readonly string[]
  readonly metadata?: unknown
  readonly message?: string
}
export interface Question extends Step {
  /** What "always" would stand for, in words. */
  readonly always: string
  readonly offersAlways: boolean
  /** Does the website show all of what is asked? If not, it can only be refused there. */
  readonly isWhole: boolean
}

const LABEL = 400
// The server's own limits (server/remote.js): over these it shows less than it was given.
const LABEL_MAX = 500
const LINE_MAX = 2000
const LINES_MAX = 590
const CHARS_MAX = 100_000
const ALWAYS_MAX = 200

type Dict = Record<string, unknown>
const dict = (value: unknown): Dict => (value && typeof value === "object" && !Array.isArray(value) ? (value as Dict) : {})
const text = (value: unknown) => (typeof value === "string" ? value : "")
const rows = (value: string, kind: Line["kind"] = "", sign = ""): Line[] => {
  const lines = value.replace(/\r\n/g, "\n").split("\n")
  if (lines.at(-1) === "") lines.pop()
  return lines.map((line) => ({ text: sign + line, kind }))
}
const dim = (value: string): Line => ({ text: value, kind: "dim" })
const oneLine = (value: string, most = LABEL) => {
  const line = value.replace(/\s+/g, " ").trim()
  return line.length > most ? `${line.slice(0, most)}…` : line
}

export function short(path: string, folder: string) {
  if (!isAbsolute(path)) return path
  const inside = relative(folder, path)
  if (!inside) return "."
  return inside.startsWith("..") || isAbsolute(inside) ? tilde(path) : inside
}
export const tilde = (path: string, home = homedir()) =>
  path === home ? "~" : path.startsWith(home + sep) ? `~${path.slice(home.length)}` : path

/** A unified diff without its file headers. What isn't one is shown as it is. */
export function diffLines(patch: string): Line[] {
  if (!/^@@/m.test(patch)) return rows(patch)
  let inside = false
  return rows(patch).flatMap(({ text: line }): Line[] => {
    if (/^(?:diff |Index: )/.test(line)) inside = false
    if (line.startsWith("@@")) inside = true
    if (!inside) return []
    if (line.startsWith("+")) return [{ text: line, kind: "add" }]
    if (line.startsWith("-")) return [{ text: line, kind: "del" }]
    return [line.startsWith("@@") || line.startsWith("\\") ? dim(line) : { text: line, kind: "" }]
  })
}

interface File {
  readonly name: string
  readonly patch: string
  readonly status: string
}
const filesOf = (metadata: unknown): File[] => {
  const { files } = dict(metadata)
  return (Array.isArray(files) ? files : []).map(dict).map((one) => ({ name: text(one.file), patch: text(one.patch), status: text(one.status) }))
}
const fileLines = (files: readonly File[], folder: string) =>
  files.flatMap((file) => [
    ...(files.length > 1 || file.status === "deleted" ? [dim(`${short(file.name, folder)}${file.status ? ` (${file.status})` : ""}`)] : []),
    ...diffLines(file.patch),
  ])
const patchLines = (value: string) =>
  rows(value).map((line): Line => (line.text.startsWith("+") ? { ...line, kind: "add" } : line.text.startsWith("-") ? { ...line, kind: "del" } : line.text.startsWith("*** ") || line.text.startsWith("@@") ? { ...line, kind: "dim" } : line))

function commandStep(command: string, workdir: string): Step {
  const place = workdir ? [dim(`in ${tilde(workdir)}`)] : []
  // (a label is one line, with single spaces)
  const fits = command.length <= LABEL && !/\s\s|[\n\t]/.test(command.trim())
  if (fits) return { label: `run ${command.trim()}`, lines: place }
  return { label: `run ${oneLine(command.trim().split("\n")[0], 120).replace(/…$/, "")}…`, lines: [...place, ...rows(command)] }
}

/** What a tool call does. The website draws the first word as a verb with an icon. */
export function stepOf(call: Call, folder: string): Step {
  const input = dict(call.input)
  const path = text(input.path) || text(input.filePath)
  const files = filesOf(call.metadata)
  const named = (label: string, lines: readonly Line[] = []): Step => ({ label: oneLine(label), lines })
  switch (call.name) {
    case "shell":
    case "bash":
      return commandStep(text(input.command), text(input.workdir) || text(input.cwd))
    case "edit":
      return named(`edit ${short(path, folder)}`, files.length ? fileLines(files, folder) : [...rows(text(input.oldString), "del", "-"), ...rows(text(input.newString), "add", "+")])
    case "write":
      return named(`write ${short(path, folder)}`, files.length ? fileLines(files, folder) : rows(text(input.content), "add", "+"))
    case "patch": {
      const patch = text(input.patchText)
      const names = files.length ? files.map((file) => file.name) : [...patch.matchAll(/^\*\*\* (?:Add|Update|Delete) File: (.+)$/gm)].map((found) => found[1])
      return named(`edit ${names.map((name) => short(name, folder)).join(", ")}`, files.length ? fileLines(files, folder) : patchLines(patch))
    }
    case "read":
      return named(`read ${short(path, folder)}`)
    case "glob":
      return named(`find ${text(input.pattern)}`)
    case "grep":
      return named(`search ${text(input.pattern)}`)
    case "webfetch":
      return named(`fetch ${text(input.url)}`)
    case "websearch":
      return named(`search the web for ${text(input.query)}`)
    case "subagent":
      return named(`agent: ${text(input.description) || text(input.agent)}`)
    case "skill":
      return named(`skill ${text(input.name) || text(input.id)}`)
    case "question":
      return named("ask a question")
    case "todowrite":
      return named("plan the steps")
    default: {
      const given = Object.keys(input).length ? JSON.stringify(input) : ""
      return named(`${call.name} ${given}`.trim())
    }
  }
}

const EDITS = new Set(["edit", "write", "patch"])

function bodyOf(asked: Asked, call: Call | undefined, folder: string): Step & { readonly isKnown: boolean } {
  const { action } = asked
  const resources = asked.resources.filter((one) => one !== "*")
  const names = resources.map((one) => short(one, folder)).join(", ")
  const reason = text(dict(asked.metadata).reason)
  const why = reason ? [dim(reason)] : []
  if (action === "shell") {
    const command = call && (call.name === "shell" || call.name === "bash") ? text(dict(call.input).command) : ""
    if (!command) return { label: "run a command", lines: [...why, ...resources.flatMap((one) => rows(one))], isKnown: resources.length > 0 }
    const step = stepOf(call!, folder)
    // (a hook may have changed the command: then this is what will really run)
    const other = resources.filter((one) => !command.includes(one))
    return { label: step.label, lines: [...why, ...step.lines, ...other.flatMap((one) => [dim("asks for:"), ...rows(one)])], isKnown: true }
  }
  if (action === "edit") {
    const files = filesOf(asked.metadata)
    if (files.length) return { label: `edit ${names || files.map((file) => short(file.name, folder)).join(", ")}`, lines: fileLines(files, folder), isKnown: files.every((file) => file.patch !== "") }
    if (call && EDITS.has(call.name)) return { label: `edit ${names}`, lines: stepOf(call, folder).lines, isKnown: true }
    return { label: `edit ${names}`, lines: [], isKnown: false }
  }
  const what = call ? stepOf(call, folder) : undefined
  if (action === "external_directory")
    return { label: `go outside this folder: ${names}`, lines: what ? [dim(`for: ${what.label}`), ...what.lines] : [], isKnown: resources.length > 0 }
  if (action === "doom_loop") return { label: "go on, after the same step failed again and again", lines: what ? [dim(what.label), ...what.lines] : [], isKnown: true }
  const given = call?.input ?? asked.metadata
  const lines = given && Object.keys(dict(given)).length ? rows(JSON.stringify(given, null, 2)) : []
  return { label: `${action.replace(/_/g, " ")} ${names}`.trim(), lines, isKnown: resources.length > 0 || lines.length > 0 }
}

/* ── as server/remote.js looks at it ── */
const ESCAPES = /\x1b(?:\[[0-9;?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\)?|[@-Z\\-_])/g
const CONTROLS = /[\x00-\x08\x0b-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g
const isSame = (value: string, max: number) => {
  const ends = value.replace(/\r\n/g, "\n").replace(/\r$/, "")
  return value.length <= max && ends.replace(ESCAPES, "").replace(CONTROLS, "") === ends
}
export const isShownWhole = ({ label, lines }: Step) =>
  isSame(label, LABEL_MAX) &&
  !label.includes("\n") &&
  lines.length <= LINES_MAX &&
  lines.reduce((sum, line) => sum + line.text.length + 20, 0) <= CHARS_MAX &&
  lines.every((line) => isSame(line.text, LINE_MAX))

/** A question for approval: everything it says yes to, or `isWhole` is false. */
export function questionOf(asked: Asked, call: Call | undefined, folder: string, from = ""): Question {
  const body = bodyOf(asked, call, folder)
  const lines = [...(from ? [dim(`asked by a helper: ${oneLine(from, 120)}`)] : []), ...(asked.message ? rows(asked.message, "dim") : []), ...body.lines]
  const save = asked.save ?? []
  const saved = save.length === 1 && save[0] === "*" ? `every ${asked.action.replace(/_/g, " ")}, in this project` : `${save.join(", ")} (in this project)`
  const offersAlways = save.length > 0 && isSame(saved, ALWAYS_MAX) && !saved.includes("\n")
  return {
    label: body.label,
    lines,
    offersAlways,
    always: offersAlways ? saved : "nothing, only this once: this is asked every time",
    isWhole: body.isKnown && isShownWhole({ label: body.label, lines }),
  }
}
