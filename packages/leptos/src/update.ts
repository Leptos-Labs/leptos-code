export * as Update from "./update.js"

import { spawnSync } from "node:child_process"
import { basename, dirname } from "node:path"

const LINES = {
  unix: ["bash", "-c", "set -o pipefail; curl -fsSL https://leptos.nl/install.sh | bash"],
  windows: ["powershell.exe", "-NoProfile", "-Command", "irm https://leptos.nl/install.ps1 | iex"],
} as const

/** `leptos update`: the line that installed it, for the folder that this program is in → its exit code */
export function update(program: string = process.execPath, env: NodeJS.ProcessEnv = process.env) {
  if (!/^leptos(?:-code)?(?:\.exe)?$/i.test(basename(program))) {
    process.stderr.write("leptos: this one runs from its source, so git updates it\n")
    return 1
  }
  const [command, ...args] = process.platform === "win32" ? LINES.windows : LINES.unix
  const { status, error } = spawnSync(command, args, { stdio: "inherit", env: { ...env, LEPTOS_CODE_BIN: dirname(program) } })
  if (error) process.stderr.write(`leptos: couldn't start ${command}: ${error.message}\n`)
  return status ?? 1
}
