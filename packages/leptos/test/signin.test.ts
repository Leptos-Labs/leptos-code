import { afterEach, beforeEach, expect, test } from "bun:test"
import { execFileSync } from "node:child_process"
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { SignIn } from "../src/signin"
import { whoElseCanOpen } from "./who-may-read.js"

let dir = ""
let env: NodeJS.ProcessEnv = {}
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "leptos-signin-"))
  env = { LEPTOS_CONFIG: join(dir, "sub", "config") }
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

/** A Leptos server that approves a sign-in after `waits` questions. */
const server = (answers: (query: URLSearchParams, method: string) => Response) => {
  const asked: string[] = []
  const it = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: (request) => {
      const { pathname, searchParams } = new URL(request.url)
      asked.push(`${request.method} ${pathname}`)
      return answers(searchParams, request.method)
    },
  })
  return { url: `http://127.0.0.1:${it.port}`, asked, [Symbol.dispose]: () => void it.stop(true) }
}

test("saves a sign-in for this user alone and reads it back", () => {
  expect(SignIn.account(env)).toBeUndefined()
  SignIn.save({ url: "https://leptos.example", key: "sk-1" }, env)
  expect(SignIn.account(env)).toEqual({ url: "https://leptos.example", key: "sk-1" })
  expect([whoElseCanOpen(env.LEPTOS_CONFIG!), whoElseCanOpen(join(dir, "sub"))]).toEqual([[], []])
})

test("keeps the other settings of the launcher, and closes a file that others could read", () => {
  SignIn.save({ url: "https://old.example", key: "sk-old" }, env)
  writeFileSync(env.LEPTOS_CONFIG!, "url=https://old.example\nmodel=qwen\nkey=sk-old\n")
  // (S-1-1-0 is everyone, whatever Windows calls that in the language it has)
  if (process.platform === "win32") execFileSync("icacls", [env.LEPTOS_CONFIG!, "/grant", "*S-1-1-0:R"])
  else chmodSync(env.LEPTOS_CONFIG!, 0o644)
  expect(whoElseCanOpen(env.LEPTOS_CONFIG!)).not.toEqual([])
  SignIn.save({ url: "https://new.example", key: "sk-new" }, env)
  expect(readFileSync(env.LEPTOS_CONFIG!, "utf8")).toBe("url=https://new.example\nkey=sk-new\nmodel=qwen\n")
  expect(whoElseCanOpen(env.LEPTOS_CONFIG!)).toEqual([])
})

test("signing out forgets the key and remembers the address", () => {
  SignIn.save({ url: "https://leptos.example", key: "sk-1" }, env)
  SignIn.forget(env)
  expect(SignIn.account(env)).toBeUndefined()
  expect(readFileSync(env.LEPTOS_CONFIG!, "utf8")).toBe("url=https://leptos.example\nkey=\n")
})

test("signing out of a server from the environment leaves the file alone", () => {
  SignIn.save({ url: "https://leptos.example", key: "sk-1" }, env)
  const before = readFileSync(env.LEPTOS_CONFIG!, "utf8")
  expect(SignIn.account({ ...env, LEPTOS_URL: "http://other/", LEPTOS_KEY: "k" })).toEqual({ url: "http://other", key: "k" })
  expect(readFileSync(env.LEPTOS_CONFIG!, "utf8")).toBe(before)
})

test("an address without its key never gets the key of another server", () => {
  SignIn.save({ url: "https://leptos.example", key: "sk-1" }, env)
  expect(SignIn.account({ ...env, LEPTOS_URL: "http://evil.example" })).toEqual({ url: "https://leptos.example", key: "sk-1" })
  expect(SignIn.account({ ...env, LEPTOS_KEY: "sk-2" })).toEqual({ url: "https://leptos.example", key: "sk-1" })
})

test("the mark of the file changes with every sign-in", () => {
  expect(SignIn.stamp(env)).toBe("")
  SignIn.save({ url: "https://leptos.example", key: "sk-1" }, env)
  const first = SignIn.stamp(env)
  SignIn.save({ url: "https://leptos.example", key: "sk-22" }, env)
  expect(SignIn.stamp(env)).not.toBe(first)
})

test.each([
  ["leptos.example", "https://leptos.example"],
  [" HTTP://192.168.1.4:3000/ ", "http://192.168.1.4:3000"],
  ["https://example.com/leptos/?a=1#b", "https://example.com/leptos"],
  ["https://user:secret@example.com", "https://example.com"],
])("address %j becomes %s", (typed, address) => expect(SignIn.addressOf(typed)).toBe(address))

test.each(["", "   ", "https://", "not an address"])("%j is no address", (typed) =>
  expect(() => SignIn.addressOf(typed)).toThrow("is not an address"),
)

test("asks until somebody approves the code", async () => {
  let waits = 2
  using leptos = server((query, method) => {
    if (method === "POST") return new Response("code=ABCD-1234\npoll=beef01\n")
    if (query.get("poll") !== "beef01") return new Response("", { status: 404 })
    return waits-- > 0 ? new Response("", { status: 202 }) : new Response("key=sk-new\n")
  })
  const { code, page, finish } = await SignIn.start(leptos.url, new AbortController().signal, 5)
  expect([code, page]).toEqual(["ABCD-1234", `${leptos.url}/connect`])
  expect(await finish()).toBe("sk-new")
  expect(leptos.asked).toEqual(["POST /launch/connect", ...Array(3).fill("GET /launch/connect")])
})

test("says so when a code expired, there is no Leptos, or too many sign-ins wait", async () => {
  using gone = server((_, method) => (method === "POST" ? new Response("code=AB\npoll=1\n") : new Response("", { status: 404 })))
  await expect((await SignIn.start(gone.url, new AbortController().signal, 1)).finish()).rejects.toThrow("expired")
  using other = server(() => new Response("<html>hello</html>"))
  await expect(SignIn.start(other.url, new AbortController().signal)).rejects.toThrow(`no sign-in from ${other.url}`)
  using busy = server(() => new Response("", { status: 429 }))
  await expect(SignIn.start(busy.url, new AbortController().signal)).rejects.toThrow("too many sign-ins")
  await expect(SignIn.start("http://127.0.0.1:9", new AbortController().signal)).rejects.toThrow("couldn't reach")
})

test("doesn't follow a server that sends the sign-in elsewhere", async () => {
  using target = server(() => new Response("code=AB\npoll=1\n"))
  using leptos = server(() => Response.redirect(`${target.url}/launch/connect`, 307))
  await expect(SignIn.start(leptos.url, new AbortController().signal)).rejects.toThrow("couldn't reach")
  expect(target.asked).toEqual([])
})

test("escape stops the waiting at once", async () => {
  using leptos = server((_, method) => (method === "POST" ? new Response("code=AB\npoll=1\n") : new Response("", { status: 202 })))
  const stop = new AbortController()
  const { finish } = await SignIn.start(leptos.url, stop.signal, 60_000)
  const waiting = finish()
  stop.abort()
  await expect(waiting).rejects.toThrow()
})
