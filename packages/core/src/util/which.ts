import whichPkg from "which"
import path from "path"
import { existsSync, lstatSync } from "fs"

export function which(cmd: string, env?: NodeJS.ProcessEnv, bin?: string) {
  const base = env?.PATH ?? env?.Path ?? process.env.PATH ?? process.env.Path ?? ""
  const full = base && bin ? base + path.delimiter + bin : base || bin
  const found = whichPkg.sync(cmd, {
    all: true,
    nothrow: true,
    path: full,
    pathExt: env?.PATHEXT ?? env?.PathExt ?? process.env.PATHEXT ?? process.env.PathExt,
  })
  return found?.find((file) => isOnPath(file, cmd, full)) ?? appExecutionAlias(cmd, full)
}

// On Windows the package looks in the working directory first: a project's own git.exe would run without a question.
function isOnPath(file: string, cmd: string, search: string | undefined) {
  if (process.platform !== "win32" || path.win32.dirname(cmd) !== ".") return true
  const directory = path.dirname(file).toLowerCase()
  return (search ?? "")
    .split(path.delimiter)
    .map((item) => item.replace(/^"(.*)"$/, "$1"))
    .some((item) => path.isAbsolute(item) && path.resolve(item).toLowerCase() === directory)
}

// Microsoft Store apps, such as PowerShell 7, put app execution aliases in WindowsApps on PATH. They launch like
// any executable, but stat rejects them with EACCES, so `which` skips them.
export function isAppExecutionAlias(file: string) {
  return (
    process.platform === "win32" &&
    lstatSync(file, { throwIfNoEntry: false })?.isSymbolicLink() === true &&
    existsSync(file)
  )
}

function appExecutionAlias(cmd: string, search: string | undefined) {
  if (process.platform !== "win32" || !search || path.win32.dirname(cmd) !== ".") return null
  const name = path.win32.extname(cmd).toLowerCase() === ".exe" ? cmd : cmd + ".exe"
  return (
    search
      .split(path.win32.delimiter)
      .filter(Boolean)
      .map((dir) => path.win32.join(dir.replace(/^"(.*)"$/, "$1"), name))
      .find(isAppExecutionAlias) ?? null
  )
}
