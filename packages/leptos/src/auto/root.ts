export * as Root from "./root.js"

import { accessSync, constants } from "node:fs"
import { join } from "node:path"
import { isWindows } from "./kit.js"

const PROGRAMS = "sudo|doas|pkexec|run0|su"
const HERE_DOCUMENT = /<<-?[ \t]*(["']?)(\w+)\1([^\n]*)\n(?:[^]*?\n)?[ \t]*\2(?=\n|$)/g
const COMMENT = /(^|[\s;&|(])#[^\n]*/g
const QUOTED = /\\[^]|'[^']*'|"(?:\\[^]|[^"\\])*"/g
const TO_A_SHELL = /\b(?:ba|z|da|k)?sh\s+(?:-\w+\s+)*-\w*c\s+(?:'([^']*)'|"((?:\\[^]|[^"\\])*)")/g
const STARTS =
  String.raw`(?:^|[;&|({` +
  "`" +
  String.raw`!\n]|\b(?:then|do|else|if|while|until|time|exec|env|command|nohup|nice|setsid|xargs|stdbuf|ionice|timeout)\s)`
const BEFORE = String.raw`(?:(?:\w+=\S*|-\S+|\d+[smhd]?|\d*[<>]+&?\S*)\s+)*`
const BECOMES_ROOT = new RegExp(`${STARTS}\\s*${BEFORE}\\\\?(?:\\/\\S*\\/)?(${PROGRAMS})(?=\\s|$)`)

/**
 * The program in a command that would ask for a password, where that is plain to see (as in the Leptos CLI,
 * code-run.js). A help for the model, not a wall: what gets past it still has no terminal to ask in.
 */
export function becomesRoot(command: string): string | undefined {
  const bare = command
    .replace(HERE_DOCUMENT, "$3")
    .replace(COMMENT, "$1")
    .replace(/(^|[\s;&|(])\\(?=\w)/g, "$1")
  const inner = [...bare.matchAll(TO_A_SHELL)].map(([, single, double]) => single ?? double ?? "")
  const named = new RegExp(`^_(${PROGRAMS})_$`).exec(bare.replace(/\s.*$/s, "").replace(/["']/g, "_"))?.[1]
  return named ?? BECOMES_ROOT.exec(bare.replace(QUOTED, "_"))?.[1] ?? inner.map(becomesRoot).find(Boolean)
}

const ONE_SUDO = /^\s*sudo\s+(?![-\s])([^]*\S)\s*$/
/** What `sudo …` runs, when it is one plain command: only then root gets exactly what the user was asked about. */
export function commandOf(command: string) {
  const rest = ONE_SUDO.exec(command)?.[1]
  if (rest === undefined) return
  const bare = rest.replace(QUOTED, "_")
  if (/[;&|<>()`\n#'"\\]/.test(bare) || /^\S*=/.test(bare) || becomesRoot(rest)) return
  return rest
}

const hasProgram = (name: string, path: string) =>
  path.split(":").some((folder) => {
    try {
      accessSync(join(folder, name), constants.X_OK)
      return folder !== ""
    } catch {
      return false
    }
  })

/** Why a command that becomes root is turned down before anybody is asked, or `undefined`. */
export function refusal(command: string, path = process.env.PATH ?? "") {
  const by = becomesRoot(command)
  if (!by) return
  if (isWindows) return `${by} can't ask for a password here. What needs an administrator the user does themselves, in a terminal that they opened as administrator`
  if (!["pkexec", "setsid"].every((name) => hasProgram(name, path)))
    return `${by} can't ask for a password here, and pkexec isn't installed, so there is no window to ask for it in. The user can run it themselves, with sudo in a terminal`
  if (commandOf(command) !== undefined) return
  return `${by} can't ask for a password here. Call shell again with only "sudo COMMAND", which asks the user in a window: one command, no options of sudo, nothing before or after it. For more steps at once: sudo sh -c '...'`
}

const quoted = (text: string) => `'${text.replaceAll("'", `'\\''`)}'`

// What pkexec runs as root: $1 the folder, $2 a process that is there for as long as root may run, $3 one to end when
// root began, then the command. Nobody else can signal what root runs, so root watches its stdin and ends its own
// session when that closes. pkexec empties the environment and starts in root's home.
const AS_ROOT = `kill -0 "$2" 2>/dev/null || exit 1
kill "$3"
exec 3<&0 </dev/null
export TERM=dumb NO_COLOR=1 PAGER=cat GIT_PAGER=cat GIT_TERMINAL_PROMPT=0
( trap "" TERM; cat <&3 >/dev/null; pkill -TERM -s 0; kill -TERM 0; sleep 2; pkill -KILL -s 0; kill -KILL 0 ) >/dev/null 2>&1 &
cd -- "$1" || exit
shift 3
exec "$@" 3<&-`
const NO_PASSWORD = "(the user gave no password, so nothing ran. Don't try it again unless they ask for it)"
const NO_ROOT = "(root was not to be had, so nothing ran. The user can run it themselves, with sudo in a terminal)"

/**
 * `sudo COMMAND` as a command that asks for the password in the system's own window. `setsid`: root ends its whole
 * session, which may not be the one of the server. The two sleeps go with this command when it is stopped. 126 and 127
 * are pkexec's own when root never began, and it takes a moment before the sleep that root ends is gone.
 */
export function withPkexec(command: string) {
  const rest = commandOf(command)
  if (rest === undefined || isWindows) return command
  return `( sleep 99999999 & echo "$!"; sleep 99999999 & echo "$!"; wait ) | {
read -r life; read -r waits
trap 'kill "$root" 2>/dev/null; exit 143' TERM INT HUP
setsid --wait pkexec /bin/sh -c ${quoted(AS_ROOT)} sh "$PWD" "$life" "$waits" ${rest} <&0 &
root=$!
wait "$root"; code=$?
case "$code" in 126|127)
sleep 0.3
kill -0 "$waits" 2>/dev/null && { [ "$code" = 126 ] && echo ${quoted(NO_PASSWORD)} || echo ${quoted(NO_ROOT)}; };; esac
kill "$life" "$waits" 2>/dev/null
exit "$code"; }`
}
