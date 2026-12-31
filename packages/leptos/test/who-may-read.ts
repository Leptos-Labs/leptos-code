import { execFileSync } from "node:child_process"
import { statSync } from "node:fs"
import { userInfo } from "node:os"

/** Who can open a file or folder beside the user: "" is nobody. The system and administrators always can. */
export function othersWho(path: string) {
  if (process.platform !== "win32") return (statSync(path).mode & 0o077).toString(8).replace(/^0$/, "")
  const names = execFileSync("icacls", [path], { encoding: "utf8" })
    .replace(path, "")
    .split("\n")
    .flatMap((line) => /^\s*(.+?):\(/.exec(line)?.[1] ?? [])
  if (!names.length) throw new Error(`icacls says nothing about ${path}`)
  return names.filter((name) => !/\\(?:SYSTEM|Administrators)$/.test(name) && !name.endsWith(`\\${userInfo().username}`)).join()
}
