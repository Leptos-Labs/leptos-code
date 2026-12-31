import { execFileSync } from "node:child_process"
import { statSync } from "node:fs"
import { userInfo } from "node:os"

export function whoElseCanOpen(path: string): string[] {
  if (process.platform !== "win32") {
    const { mode } = statSync(path)
    return [...(mode & 0o070 ? ["group"] : []), ...(mode & 0o007 ? ["everyone"] : [])]
  }
  const names = execFileSync("icacls", [path], { encoding: "utf8" })
    .replace(path, "")
    .split("\n")
    .flatMap((line) => /^\s*(.+?):\(/.exec(line)?.[1] ?? [])
  if (!names.length) throw new Error(`icacls says nothing about ${path}`)
  const isExpected = (name: string) => /\\(?:SYSTEM|Administrators)$/.test(name) || name.endsWith(`\\${userInfo().username}`)
  return names.filter((name) => !isExpected(name))
}
