export * as SignIn from "./signin.js"

import { chmodSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs"
import { homedir, hostname } from "node:os"
import { dirname, join } from "node:path"
import { setTimeout as sleep } from "node:timers/promises"

const EVERY_MS = 2000
const TRIES = 300
const EXPIRED = "that sign-in has expired: /login starts another"

export interface Account {
  readonly url: string
  readonly key: string
}

// The same file as `leptos login` writes, so one sign-in is enough for both.
export const file = (env: NodeJS.ProcessEnv = process.env) =>
  env.LEPTOS_CONFIG || join(env.XDG_CONFIG_HOME || join(homedir(), ".config"), "leptos", "config")

const linesOf = (path: string) => {
  try {
    return readFileSync(path, "utf8").split("\n").filter(Boolean)
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return []
    throw e
  }
}
const valueOf = (lines: string[], name: string) => lines.findLast((line) => line.startsWith(`${name}=`))?.slice(name.length + 1) ?? ""

/** Who is signed in, from the environment for one run or else from the file. */
export function account(env: NodeJS.ProcessEnv = process.env): Account | undefined {
  // (a key belongs to its server: the two only count as a pair)
  if (env.LEPTOS_URL && env.LEPTOS_KEY) return { url: trimmed(env.LEPTOS_URL), key: env.LEPTOS_KEY }
  const lines = linesOf(file(env))
  const [url, key] = [valueOf(lines, "url"), valueOf(lines, "key")]
  return url && key ? { url: trimmed(url), key } : undefined
}
const trimmed = (url: string) => url.replace(/\/+$/, "")

/** Changes when somebody signs in or out, also with `leptos login`. */
export function stamp(env: NodeJS.ProcessEnv = process.env) {
  try {
    const { mtimeMs, size } = statSync(file(env))
    return `${mtimeMs}:${size}`
  } catch {
    return ""
  }
}

/** What is kept beside the account, like the model that was picked last. */
export const recall = (name: string, env: NodeJS.ProcessEnv = process.env) => valueOf(linesOf(file(env)), name)

export const save = ({ url, key }: Account, env: NodeJS.ProcessEnv = process.env) => remember({ url, key }, env)
export function remember(values: Readonly<Record<string, string>>, env: NodeJS.ProcessEnv = process.env) {
  const path = file(env)
  const rest = linesOf(path).filter((line) => !(line.slice(0, line.indexOf("=")) in values))
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
  const next = `${path}.${process.pid}`
  writeFileSync(next, `${[...Object.entries(values).map(([name, value]) => `${name}=${value}`), ...rest].join("\n")}\n`, { mode: 0o600 })
  chmodSync(next, 0o600)
  renameSync(next, path)
}
export const forget = (env: NodeJS.ProcessEnv = process.env) => {
  const now = account({ ...env, LEPTOS_URL: "", LEPTOS_KEY: "" })
  if (now) save({ url: now.url, key: "" }, env)
}

export function addressOf(text: string) {
  const address = /^https?:\/\//i.test(text.trim()) ? text.trim() : `https://${text.trim()}`
  if (!text.trim() || !URL.canParse(address)) throw new Error(`"${text}" is not an address`)
  const { protocol, host, pathname } = new URL(address)
  return trimmed(`${protocol}//${host}${pathname}`)
}

const found = (text: string, name: string, allowed: string) => new RegExp(`^${name}=(${allowed}+)$`, "m").exec(text)?.[1] ?? ""

/** A code to type on the website, which then gives this computer a key of its own. */
export async function start(base: string, signal: AbortSignal, every = EVERY_MS) {
  const ask = async (method: "GET" | "POST", query: Record<string, string>) => {
    try {
      return await fetch(`${base}/launch/connect?format=text&${new URLSearchParams(query)}`, { method, signal, redirect: "error" })
    } catch (e) {
      if (signal.aborted) throw e
      throw new Error(`couldn't reach ${base}`)
    }
  }
  const begun = await ask("POST", { name: hostname().slice(0, 32) })
  const text = begun.ok ? await begun.text() : ""
  const code = found(text, "code", "[A-Z0-9-]")
  const poll = found(text, "poll", "[a-f0-9]")
  if (!code || !poll) throw new Error(begun.status === 429 ? "too many sign-ins waiting, try again in a few minutes" : `no sign-in from ${base}`)
  const finish = async () => {
    for (let i = 0; i < TRIES; i++) {
      await sleep(every, undefined, { signal })
      const answer = await ask("GET", { poll })
      if (answer.status === 200) {
        const key = found(await answer.text(), "key", "\\S")
        if (key) return key
      }
      if (answer.status !== 202) break
    }
    throw new Error(EXPIRED)
  }
  return { code, page: `${base}/connect`, finish }
}
