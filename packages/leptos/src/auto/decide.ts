export * as Decide from "./decide.js"

import type { Permission } from "@opencode/schema/permission"
import { homedir } from "node:os"
import { isAbsolute, join, resolve } from "node:path"
import { dangerIn } from "./auto-rules.js"
import { commandKey } from "./code-keys.js"
import { isSecret, isWithin, locate, shown } from "./code-paths.js"
import { asTyped, isWindows } from "./kit.js"
import { Root } from "./root.js"

/** One request for permission, as the server's `evaluate` hook gives it. */
export interface Asked {
  readonly action: string
  readonly resources: readonly string[]
  readonly metadata?: Record<string, unknown>
  readonly paths?: readonly string[]
  /** The user's own rule for each resource. */
  readonly own?: readonly (Permission.Rule | undefined)[]
  readonly saved?: boolean
  readonly effect: Permission.Effect
  /** The tool that asks, when that is known. */
  readonly tool?: string
}
export interface Verdict {
  readonly effect: Permission.Effect
  readonly why?: string
  /** No "Allow always" for this one. */
  readonly once?: boolean
}

const ALLOW: Verdict = { effect: "allow" }
const ask = (why?: string, once = false): Verdict => ({ effect: "ask", ...(why && { why }), ...(once && { once }) })

export const SECRET = "this file may hold passwords or keys"
const STEERS = "other programs run or obey this file"
const AS_ROOT = "it runs as root, so it is asked about every time"
const LATER = "it will run later, with nobody there to ask"
const PLAN_EDIT = "Plan mode is on: no files are changed now. Give the plan in words."
const PLAN = "plan mode is on, and this may change something"
const ON_WINDOWS = "it can't judge commands on Windows"
const ELSEWHERE = "it names a folder on another computer, which gets your Windows sign-in when it is opened"
const ENVIRONMENT = "it shows the environment"
const outside = (path: string) => `outside the project folder: ${shown(path)}`

// Nothing leaves this computer or changes on it, or it asks by itself for each thing it does.
const HARMLESS = new Set([
  "read",
  "grep",
  "glob",
  "question",
  "todowrite",
  "skill",
  "websearch",
  "subagent",
  "structured_output",
  "cd",
  "opencode_list_mcp_resources",
  "opencode_list_mcp_events",
])
const LOOKS = new Set(["read", "grep", "glob"])
const EDITS = new Set(["edit", "write", "patch"])

const isUniversal = (pattern: string) => /^\*+(?: \*)?$/.test(pattern)
const isNamed = (rule: Permission.Rule) => !isUniversal(rule.resource)
// ("*.env" and "~/.ssh/*" are about secrets, "src/*" isn't, also when there is a secret in it)
const namesSecret = (rule: Permission.Rule, root: string) =>
  [rule.resource, rule.resource.replace(/\*+/g, "")].some(
    (pattern) => pattern !== "" && isSecret(resolve(root, asTyped(pattern))),
  )

const OPENS = new Set([...LOOKS, ...EDITS, "shell"])
/** Why a tool may not even look at the path it was given: some paths of Windows do harm by being looked at. */
export function unopened(tool: string, input: unknown, root: string): string | undefined {
  if (!isWindows || !OPENS.has(tool)) return
  const { path, workdir } = Object(input) as { path?: unknown; workdir?: unknown }
  try {
    for (const one of [path, workdir]) if (typeof one === "string") locate(root, one)
  } catch (error) {
    return (error as Error).message
  }
}

/** What the user's own rules make of it: the strictest of all resources. */
export function ownOf({ own = [], resources, effect }: Asked): "allow" | "ask" | "named ask" | undefined {
  const asks = own.filter((rule) => rule?.effect === "ask")
  if (asks.length) return asks.some((rule) => rule && isNamed(rule)) ? "named ask" : "ask"
  // (a project's rule can still make it stricter, not looser)
  return resources.length > 0 && resources.every((_, at) => own[at]?.effect === "allow") && effect === "allow"
    ? "allow"
    : undefined
}

const text = (value: unknown) => (typeof value === "string" ? value : "")
export const commandOf = (asked: Asked) => text(asked.metadata?.command) || asked.resources.join("\n")
/** The command as one that starts in the project folder, which is where the rules think it starts. */
export function fromRoot(asked: Asked, root: string) {
  const [command, cwd] = [commandOf(asked), text(asked.metadata?.cwd)]
  return !cwd || locate(root, cwd).real === locate(root, ".").real ? command : `cd ${JSON.stringify(cwd)} && ${command}`
}
const TELLS_SECRET = /may hold passwords or keys|shows the environment/
/** Why a command would show a secret, or "". */
export function secretIn(command: string, root: string) {
  // (a \ is part of a path in PowerShell, and means nothing to Git Bash. $env:X is $X)
  const readings = isWindows ? [command, command.replaceAll("\\", "/").replace(/(\$\{?)env:/gi, "$1")] : [command]
  return readings.map((one) => dangerIn(one, root).why).find((why) => TELLS_SECRET.test(why)) ?? ""
}
/** What only Windows has, for a command in PowerShell or Git Bash: the rules are for bash. */
function everyTimeOnWindows(command: string) {
  if (/(?:^|[^:\w\\/]|::)(?:\\\\|\/\/)[^\\/\s]/.test(command)) return ELSEWHERE
  if (/(?<!\$\{?)\benv:|\bGetEnvironmentVariable/i.test(command)) return ENVIRONMENT
}
// Words that every shell of Windows reads in the same way.
const isPlain = (command: string) => /^[\w\s./:=@+-]*$/.test(command) && !/(?:^|\s)@/.test(command)
// (upstream saves "git log *" for `git log > file` too)
const writesFile = (command: string) =>
  />/.test(
    command
      .replace(/\\[^]|'[^']*'|"(?:\\[^]|[^"\\])*"/g, "_")
      .replace(/\d*>{1,2}\s*(?:\/dev\/null\b|&\d)|&>\s*\/dev\/null\b/g, ""),
  )

/** The files and folders a request is about. */
export function pathsOf(asked: Asked, root: string): string[] {
  if (asked.action === "grep" || asked.action === "glob")
    return [resolve(root, text(asked.metadata?.absolute) || text(asked.metadata?.path) || ".")]
  if (asked.action === "external_directory") return asked.resources.map((path) => path.replace(/\/\*$/, "") || "/")
  return (asked.paths ?? asked.resources).map((path) => (isAbsolute(path) ? path : resolve(root, path)))
}

/** Whether a request only looks for what another request of the same call will ask about, with more to go on. */
const isAskedAgain = ({ action, tool, metadata }: Asked) =>
  action === "external_directory" && (EDITS.has(tool ?? "") || metadata?.command !== undefined)

const planFolder = () => join(homedir(), ".opencode", "plan")

/** What holds in every mode, whatever was allowed before. */
export function always(asked: Asked, root: string, isPlan: boolean): Verdict | undefined {
  if (asked.effect === "deny") return { effect: "deny" }
  if (asked.action === "shell") {
    const command = commandOf(asked)
    if (Root.becomesRoot(command)) return ask(AS_ROOT, true)
    const why = isWindows && everyTimeOnWindows(command)
    if (why) return ask(why, true)
    const secret = secretIn(fromRoot(asked, root), root)
    if (secret) return ask(`it ${secret}`.replace(/^it (?=["“'])/, ""), true)
  }
  if (isPlan && asked.action === "edit") {
    const isPlanFile = pathsOf(asked, root).every((path) => isWithin(planFolder(), locate(root, path).real))
    return isPlanFile ? ask("this writes the plan to a file", true) : { effect: "deny", why: PLAN_EDIT }
  }
  if (!LOOKS.has(asked.action) && asked.action !== "edit" && asked.action !== "external_directory") return
  if (isAskedAgain(asked)) return
  // (the names in a folder are no secret; what is in its files is)
  const secrets = asked.action === "glob" ? [] : pathsOf(asked, root).filter((path) => locate(root, path).secret)
  const allowed = asked.own?.length
    ? asked.own.every((rule) => rule?.effect === "allow" && namesSecret(rule, root))
    : false
  if (secrets.length && !allowed) return ask(SECRET, true)
}

/** Whether an earlier "Allow always" goes for this: it was for commands, and for the plain files of the project. */
function isCovered(asked: Asked, root: string) {
  if (!asked.saved) return false
  if (asked.action === "shell") return !writesFile(commandOf(asked)) && (!isWindows || isPlain(commandOf(asked)))
  return (
    asked.action !== "edit" ||
    pathsOf(asked, root)
      .map((path) => locate(root, path))
      .every((place) => !place.outside && !place.steers)
  )
}

/** Build: looking around goes by itself, the rest is asked. The user's own rules and "Allow always" come first. */
export function build(asked: Asked, root: string, isPlan = false): Verdict {
  const fixed = always(asked, root, isPlan)
  if (fixed) return fixed
  const own = ownOf(asked)
  const isLook = asked.action === "shell" && !isWindows && commandKey(fromRoot(asked, root), root).looks
  if (own === "ask" || own === "named ask") return ask()
  if (
    isPlan &&
    !isLook &&
    !HARMLESS.has(asked.action) &&
    asked.action !== "webfetch" &&
    asked.action !== "external_directory"
  )
    return ask(PLAN, true)
  if (own === "allow") return ALLOW
  if (asked.effect === "ask") return ask()
  if (isLook || HARMLESS.has(asked.action) || isAskedAgain(asked)) return ALLOW
  if (isCovered(asked, root)) return ALLOW
  if (asked.action === "edit") {
    const places = pathsOf(asked, root).map((path) => locate(root, path))
    const away = places.find((place) => place.outside)
    if (away) return ask(outside(away.real), true)
    if (places.some((place) => place.steers)) return ask(STEERS, true)
  }
  return asked.action === "external_directory" ? ask(outside(pathsOf(asked, root)[0] ?? "")) : ask()
}

/** One call in the words of the rules and the check of auto mode. */
export interface Call {
  readonly name: string
  readonly args?: string
  readonly plan?: Record<string, unknown>
  readonly mcp?: { readonly server: string; readonly tool: string }
}

const MOST_OF_CHANGE = 6000
const cut = (value: string) =>
  value.length > MOST_OF_CHANGE ? `${value.slice(0, MOST_OF_CHANGE)}\n(cut short)` : value

const looksAt = (name: string, path: string, root: string): Call => {
  const { secret, outside } = locate(root, path)
  return {
    name,
    plan: { needs: secret || outside ? "outside" : "", key: secret ? "read: " : "read in: ", args: { path } },
  }
}
/** What `plan` of the CLI's edit tools makes of a file: "edit" is a plain file of the project. */
const editOf = (path: string, change: unknown, root: string): Call => {
  const { outside, secret, steers } = locate(root, path)
  const isPlain = !outside && !secret && !steers
  const plan = {
    needs: isPlain ? "edit" : "outside",
    key: isPlain ? "edit" : `edit: ${path}`,
    args: { path, ...(change !== undefined && { change }) },
  }
  return { name: "write_file", plan }
}

/** The calls auto mode has to judge for a request: all have to be fine. */
export function callsOf(asked: Asked, root: string): Call[] {
  if (asked.action === "shell") {
    const command = fromRoot(asked, root)
    const { looks, keys, covers } = commandKey(command, root)
    return [{ name: "run", plan: { needs: looks ? "" : "run", key: keys.join("\n"), keys, covers, args: { command } } }]
  }
  const paths = pathsOf(asked, root)
  if (asked.action === "read") return paths.map((path) => looksAt("read_file", path, root))
  if (asked.action === "grep" || asked.action === "external_directory")
    return paths.map((path) => looksAt("search_files", path, root))
  if (asked.action === "edit") {
    const files = Array.isArray(asked.metadata?.files) ? (asked.metadata.files as Array<Record<string, unknown>>) : []
    // (a file that goes is not something the edit tools of the CLI could do)
    const gone = files.filter((file) => file.status === "deleted")
    const change = cut(files.map((file) => text(file.patch) || text(file.diff)).join("\n"))
    return [
      ...paths.map((path) => editOf(path, change, root)),
      ...(gone.length
        ? [
            {
              name: "delete",
              mcp: { server: "edit tool", tool: "delete files" },
              args: JSON.stringify({ files: gone.map((file) => file.file ?? file.path), change }),
            },
          ]
        : []),
    ]
  }
  // Everything else is only known by its name and what goes in: tools of MCP servers, web pages, other sessions.
  return [
    {
      name: asked.action,
      mcp: { server: "tools", tool: asked.action },
      args: JSON.stringify({ resources: asked.resources, ...asked.metadata }),
    },
  ]
}

/** What auto mode does before it thinks of a check: `undefined` leaves it to the rules and the check. */
export function auto(asked: Asked, root: string): Verdict | undefined {
  const fixed = always(asked, root, false)
  if (fixed) return fixed
  if (isWindows && asked.action === "shell") return ask(ON_WINDOWS, true)
  const own = ownOf(asked)
  if (own === "named ask") return ask("your own settings say to ask")
  if (own === "allow") return ALLOW
  if (asked.effect === "ask" && own === undefined) return ask("a rule says to ask")
  // (an automation gets its yes once, for every run: that is not for a check to give)
  if (asked.metadata?.unattended === true) return ask(LATER, true)
  if (isAskedAgain(asked) || isCovered(asked, root)) return ALLOW
  if (asked.action === "glob" || (HARMLESS.has(asked.action) && !LOOKS.has(asked.action))) return ALLOW
}

/** For `isFresh`: what was there before the agent wrote it stays old. */
export const existing = (asked: Asked, root: string) =>
  asked.action === "edit" ? pathsOf(asked, root).map((path) => locate(root, path).real) : []
