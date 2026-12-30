import { afterEach, expect, test } from "bun:test"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Effect, Exit, Queue, Scope, Stream } from "effect"
import { Mode } from "../../src/mode.js"
import { modeFor } from "../../src/remote/mode.js"
import { nameOf, remotePlugin, websiteCommands, type Core } from "../../src/remote/plugin.js"
import { SignIn } from "../../src/signin.js"
import { stub, until } from "./stub.js"

const PACE = { batch: 5, first: 20, most: 40, beat: 200, goodbye: 300 }
const ID = "ses_one"
const cleanups: (() => unknown)[] = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

function signedIn(url: string) {
  const folder = mkdtempSync(join(tmpdir(), "leptos-remote-"))
  const names = ["LEPTOS_CONFIG", "LEPTOS_URL", "LEPTOS_KEY"] as const
  const before = names.map((name) => process.env[name])
  for (const name of names) delete process.env[name]
  process.env.LEPTOS_CONFIG = join(folder, "config")
  SignIn.save({ url, key: "lp-one" })
  cleanups.push(() => {
    names.forEach((name, at) => (before[at] === undefined ? delete process.env[name] : (process.env[name] = before[at])))
    rmSync(folder, { recursive: true })
  })
}

const session = (id: string, more: object = {}) => ({ id, title: "New session - 2026-12-30T10:00:00.000Z", agent: "build", model: { id: "tooly", providerID: "leptos" }, location: { directory: "/work" }, time: {}, ...more })

/** One folder's plugin, on a host that only writes down what it is asked to do. */
async function open(storage: Map<string, any>, sessions: Map<string, any>) {
  const done: [string, any][] = []
  const shown: any[] = []
  const events = Effect.runSync(Queue.unbounded<any>())
  const scope = Effect.runSync(Scope.make())
  const handlers: any = {}
  let kept = 0
  const does = (name: string) => (input: any) => Effect.sync(() => void done.push([name, input]))
  const change = (type: string, input: any, more: object) => {
    sessions.set(input.sessionID, { ...sessions.get(input.sessionID), ...more })
    Queue.offerUnsafe(events, { id: `evt_${type}`, type, data: { sessionID: input.sessionID, ...more } })
  }
  const ctx: any = {
    location: { directory: "/work" },
    rpc: { register: (_: unknown, methods: any) => Effect.sync(() => (Object.assign(handlers, methods), { events: { emit: (_: string, data: any) => Effect.sync(() => void shown.push(data)) } })) },
    event: { subscribe: () => Stream.fromQueue(events) },
    storage: {
      get: (key: string) => Effect.sync(() => storage.get(key)),
      set: (key: string, value: any) => Effect.sync(() => void storage.set(key, value)),
      remove: (key: string) => Effect.sync(() => void storage.delete(key)),
      scan: () => Effect.sync(() => ({ entries: [...storage].map(([key, value]) => ({ key, value })) })),
    },
    agent: { list: does("load") },
    command: { list: () => Effect.succeed({ data: [{ name: "review" }, { name: "mine", description: "my own" }, { name: "auto" }, { name: "Login" }] }) },
    model: {
      default: () => Effect.succeed({ data: undefined }),
      list: () => Effect.succeed({ data: [{ id: "tooly", name: "Tooly", providerID: "leptos", variants: [{ id: "high" }] }, { id: "plain", name: "Plain", providerID: "leptos", variants: [] }] }),
    },
    permission: { reply: does("reply") },
    session: {
      get: ({ sessionID }: any) => Effect.suspend(() => (sessions.has(sessionID) ? Effect.succeed(sessions.get(sessionID)) : Effect.fail(new Error("no such session")))),
      create: (input: any) => Effect.sync(() => (done.push(["create", input]), sessions.set("ses_new", session("ses_new", input)), sessions.get("ses_new"))),
      prompt: does("prompt"),
      command: does("command"),
      interrupt: does("interrupt"),
      compact: does("compact"),
      wait: does("wait"),
      update: (input: any) => Effect.sync(() => change("session.renamed", input, { title: input.title })),
      switchAgent: (input: any) => Effect.sync(() => change("session.agent.selected", input, { agent: input.agent })),
      switchModel: (input: any) => Effect.sync(() => change("session.model.selected", input, { model: input.model })),
      form: { cancel: does("cancel") },
    },
  }
  const core: Core = {
    keep: Effect.acquireRelease(Effect.sync(() => void kept++), () => Effect.sync(() => void kept--)),
    messages: () => Effect.succeed([]),
    message: () => Effect.succeed(undefined),
    inbox: () => Effect.succeed([]),
    isRunning: () => Effect.succeed(false),
    takeBack: () => Effect.void,
    putBack: () => Effect.void,
    fork: () => Effect.succeed(session("ses_fork") as never),
  }
  await Effect.runPromise(remotePlugin(Effect.succeed(core), PACE).effect(ctx).pipe(Effect.provideService(Scope.Scope, scope)) as Effect.Effect<void>)
  const close = () => Effect.runPromise(Scope.close(scope, Exit.void))
  cleanups.push(close)
  return {
    done,
    shown,
    storage,
    kept: () => kept,
    close,
    emit: (type: string, data: object) => void Queue.offerUnsafe(events, { id: `evt_${type}`, type, data }),
    call: (name: "get" | "start" | "stop", input: object): Promise<any> => Effect.runPromise(handlers[name](input)),
    did: (name: string) => done.filter(([what]) => what === name).map(([, input]) => input),
  }
}
function start() {
  const web = stub()
  cleanups.push(web.stop)
  signedIn(web.url)
  return { web, storage: new Map<string, any>(), sessions: new Map<string, any>([[ID, session(ID)]]) }
}
const shared = async () => {
  const { web, storage, sessions } = start()
  const app = await open(storage, sessions)
  await app.call("start", { sessionID: ID, name: "" })
  await until(() => web.events().some((one) => one.type === "end" || one.type === "reset"))
  return { web, storage, sessions, app }
}
const asked = (id: string, more: object = {}) => ({ id, sessionID: ID, action: "shell", resources: ["git push"], save: ["git push *"], ...more })

test("/rc shares a session, a second time gives the same one, and stopping takes it off", async () => {
  const { web, app, storage } = await shared()
  expect(web.info()).toMatchObject({ folder: "/work", title: "", model: "tooly", mode: "build", plan: false })
  expect(await app.call("start", { sessionID: ID, name: "" })).toMatchObject({ state: "on", url: `${web.url}/code/${web.last()}` })
  expect(web.sessions.size).toBe(1)
  expect(app.kept()).toBe(1)
  expect(storage.size).toBe(1)
  expect(JSON.stringify([...storage])).not.toContain("lp-one")
  expect(await app.call("stop", { sessionID: ID })).toMatchObject({ state: "off" })
  expect([web.sessions.size, web.closed.length, storage.size, app.kept()]).toEqual([0, 1, 0, 0])
})

test("a name goes to the session, and the website follows its title", async () => {
  const { web, storage, sessions } = start()
  const app = await open(storage, sessions)
  await app.call("start", { sessionID: ID, name: "  my   talk " })
  await until(() => web.info().title === "my talk")
  sessions.set(ID, { ...sessions.get(ID), title: "By the AI" })
  app.emit("session.renamed", { sessionID: ID, title: "By the AI" })
  await until(() => web.info().title === "By the AI")
  expect(nameOf(`\u001b[31mred\u001b[0m\n${"x".repeat(80)}`)).toBe(`red ${"x".repeat(56)}`)
})

test("signed out: it says so and shares nothing", async () => {
  const { web, storage, sessions } = start()
  SignIn.forget()
  const app = await open(storage, sessions)
  expect(await app.call("start", { sessionID: ID, name: "" })).toMatchObject({ state: "off", why: expect.stringContaining("/login") })
  expect([web.sessions.size, storage.size]).toEqual([0, 0])
})

test("words from the website are the user's, and refuse what still waits", async () => {
  const { web, app } = await shared()
  app.emit("permission.asked", asked("per_1"))
  await until(() => web.events().some((one) => one.type === "ask"))
  web.command({ type: "say", text: "/not a command" })
  await until(() => app.did("reply").length)
  expect(app.did("prompt")).toMatchObject([{ sessionID: ID, text: "/not a command", delivery: "steer" }])
  expect(app.did("reply")).toMatchObject([{ requestID: "per_1", decision: "reject", message: expect.any(String) }])
  web.command({ type: "stop" })
  await until(() => app.did("interrupt").length)
})

test("an answer counts for the question that was shown, once", async () => {
  const { web, app } = await shared()
  app.emit("permission.asked", asked("per_1"))
  const ask = await until(() => web.events().find((one) => one.type === "ask"))
  expect(ask).toMatchObject({ always: "git push * (in this project)" })
  web.command({ type: "answer", choice: "once", ask: ask.id, n: ask.n + 1 })
  web.command({ type: "answer", choice: "yes" })
  web.command({ type: "answer", choice: "always" })
  web.command({ type: "answer", choice: "once" })
  await until(() => app.did("reply").length)
  await Bun.sleep(50)
  expect(app.did("reply")).toEqual([{ sessionID: ID, requestID: "per_1", decision: "always", message: undefined }])
})

test("a question too long to show can't be allowed from the website", async () => {
  const { web, app } = await shared()
  app.emit("permission.asked", asked("per_1", { resources: [`echo ${"x".repeat(3000)}`] }))
  expect(await until(() => web.events().find((one) => one.type === "ask"))).toMatchObject({ cut: true })
  web.command({ type: "answer", choice: "once" })
  await until(() => web.events().filter((one) => one.type === "ask").length === 2)
  expect(app.did("reply")).toEqual([])
  web.command({ type: "answer", choice: "no" })
  expect(await until(() => app.did("reply")[0])).toMatchObject({ decision: "reject" })
})

test("the website never turns auto mode on", async () => {
  const { web, app, sessions } = await shared()
  await until(() => web.info().commands)
  expect(web.info().commands.map((one: any) => one.id)).toEqual(["plan", "auto", "compact", "undo", "redo", "status", "rename", "fork", "remote", "review", "mine"])
  for (const text of ["", "on", "off", "yes"]) web.command({ type: "do", id: "auto", text })
  web.command({ type: "do", id: "Login", text: "" })
  web.command({ type: "do", id: "mine", text: "now" })
  await until(() => app.did("command").length)
  expect(app.did("command")).toMatchObject([{ name: "mine", text: "now" }])
  expect(sessions.get(ID).agent).toBe("build")
  expect(Mode.isAuto(ID)).toBe(false)
  expect(web.info().mode).toBe("build")
  expect(websiteCommands([{ name: "AUTO" }, { name: "auto" }, { name: "plan" }]).filter((one) => one.custom)).toEqual([])
  for (const text of ["on", "", "off"]) for (const now of ["build", "plan"] as const) expect(modeFor("auto", text, now)).toBeUndefined()
})

test("auto mode of the terminal shows on the website, which can stop it and brings it to no other session", async () => {
  const { web, app, sessions } = await shared()
  await until(() => web.info().commands)
  cleanups.push(() => Mode.turnOff(ID))
  Mode.set(ID, true)
  await until(() => web.info().mode === "auto")
  web.command({ type: "new" })
  await until(() => app.did("create").length)
  for (const id of sessions.keys()) if (id !== ID) expect(Mode.isAuto(id)).toBe(false)
  web.command({ type: "do", id: "auto", text: "on" }, [...web.sessions.keys()][0])
  await until(() => !Mode.isAuto(ID))
  await until(() => web.info([...web.sessions.keys()][0]).mode === "build")
})

test("plan, model and reasoning level", async () => {
  const { web } = await shared()
  web.command({ type: "do", id: "plan", text: "on" })
  await until(() => web.info().plan === true && web.info().mode === "plan")
  web.command({ type: "do", id: "plan", text: "" })
  await until(() => web.info().mode === "build")
  web.command({ type: "set", effort: "high" })
  await until(() => web.info().effort === "high")
  web.command({ type: "set", model: "plain" })
  await until(() => web.info().model === "plain" && web.info().effort === "")
  web.command({ type: "set", model: "nope" })
  await until(() => web.events().some((one) => one.type === "note" && /no model nope/.test(one.text)))
  expect(web.info().model).toBe("plain")
})

test("a restart of the service shares it again, and takes the old one off", async () => {
  const { web, app, storage, sessions } = await shared()
  const id = web.last()
  // (one that crashed says no goodbye)
  await until(() => storage.get(`session:${ID}`).id === id)
  const before = new Map(storage)
  await app.close()
  expect(storage.size).toBe(1)
  const again = await open(before, sessions)
  await until(() => web.events().length)
  expect(web.closed).toContain(id)
  expect(await again.call("get", { sessionID: ID })).toMatchObject({ state: "on" })
})

test("another account, or a session that is gone, isn't shared again", async () => {
  const { app, web, storage, sessions } = await shared()
  await app.close()
  web.keys.add("lp-two")
  SignIn.save({ url: web.url, key: "lp-two" })
  await open(storage, sessions)
  await until(() => storage.size === 0)
  expect(web.sessions.size).toBe(0)
})

test("a session that is deleted, and a key that no longer counts, end it", async () => {
  const { app, web, storage } = await shared()
  app.emit("session.deleted", { sessionID: ID })
  await until(() => storage.size === 0 && web.sessions.size === 0)
  await app.call("start", { sessionID: ID, name: "" })
  await until(() => web.events().length)
  web.keys.clear()
  await until(() => app.shown.at(-1)?.state === "off")
  expect(app.shown.at(-1).why).not.toBe("")
  expect(storage.size).toBe(0)
})

test("signing out ends it within seconds", async () => {
  const { app, web, storage } = await shared()
  SignIn.forget()
  await until(() => app.shown.at(-1)?.why === "signed out", 4000)
  expect([storage.size, web.sessions.size]).toEqual([0, 0])
})

test("a session in another folder is left to that folder's plugin", async () => {
  const { web, storage, sessions } = start()
  const { url, key } = SignIn.account()!
  const print = new Bun.CryptoHasher("sha256").update(`${url}\n${key}`).digest("hex").slice(0, 32)
  sessions.set(ID, session(ID, { location: { directory: "/elsewhere" } }))
  storage.set(`session:${ID}`, { id: "", print })
  const app = await open(storage, sessions)
  expect(await until(() => app.did("load")[0])).toEqual({ location: { directory: "/elsewhere" } })
  expect([web.sessions.size, storage.size]).toEqual([0, 1])
})

test("a new one from the website is shared as well", async () => {
  const { web, app } = await shared()
  web.command({ type: "new" })
  await until(() => web.sessions.size === 2)
  expect(app.did("create")).toMatchObject([{ agent: "build", location: { directory: "/work" } }])
  expect(app.did("create")[0].permissions).toBeUndefined()
})
