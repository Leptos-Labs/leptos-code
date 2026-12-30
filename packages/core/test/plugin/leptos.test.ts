import { Config } from "@opencode/core/config"
import { Model } from "@opencode/core/model"
import { Plugin } from "@opencode/core/plugin"
import { PluginHost } from "@opencode/core/plugin/host"
import { Provider } from "@opencode/core/provider"
import { LeptosPlugin } from "@leptos/code/provider"
import { SignIn } from "@leptos/code/signin"
import { afterEach, beforeEach, describe, expect } from "bun:test"
import { Effect, Layer } from "effect"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { testEffect } from "../lib/effect"
import { eventually } from "../lib/eventually"
import { PluginTestLayer } from "./fixture"

const it = testEffect(Layer.merge(PluginTestLayer, Config.testLayer()))
const LEPTOS = Provider.ID.make("leptos")
const saved = { config: process.env.LEPTOS_CONFIG, url: process.env.LEPTOS_URL, key: process.env.LEPTOS_KEY }
let dir = ""

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "leptos-provider-"))
  process.env.LEPTOS_CONFIG = join(dir, "config")
  delete process.env.LEPTOS_URL
  delete process.env.LEPTOS_KEY
})
afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
  for (const [name, value] of [["LEPTOS_CONFIG", saved.config], ["LEPTOS_URL", saved.url], ["LEPTOS_KEY", saved.key]] as const)
    value === undefined ? delete process.env[name] : (process.env[name] = value)
})

const server = Effect.acquireRelease(
  Effect.sync(() => {
    const keys: (string | null)[] = []
    const state = { status: 200, models: [{ id: "qwen:30b", display_name: "Qwen", where: "this computer", vision: true, context: 65_536 }, { id: "tiny", tools: false }, { id: "" }] as unknown[] }
    const it = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: (request) => {
        if (new URL(request.url).pathname !== "/v1/models") return new Response("", { status: 404 })
        keys.push(request.headers.get("authorization"))
        return state.status === 200 ? Response.json({ data: state.models }) : new Response("", { status: state.status })
      },
    })
    return { url: `http://127.0.0.1:${it.port}`, keys, state, stop: () => it.stop(true) }
  }),
  (leptos) => Effect.promise(() => leptos.stop()),
)

const start = Effect.gen(function* () {
  const plugin = yield* Plugin.Service
  yield* LeptosPlugin.effect(yield* PluginHost.make(plugin, "leptos"))
})

const names = Effect.gen(function* () {
  const models = yield* Model.Service
  return (yield* models.all()).filter((model) => model.providerID === LEPTOS).map((model) => model.name).toSorted()
})

describe("LeptosPlugin", () => {
  it.live("has no provider before somebody signs in, and one right after", () =>
    Effect.gen(function* () {
      const leptos = yield* server
      const providers = yield* Provider.Service
      yield* start
      yield* Effect.promise(() => Bun.sleep(50))
      expect(yield* providers.get(LEPTOS)).toBeUndefined()
      expect(leptos.keys).toEqual([])

      SignIn.save({ url: leptos.url, key: "sk-1" })
      yield* eventually(names, (found) => found.length === 2)
      expect(yield* names).toEqual(["Qwen · this computer", "tiny"])
      expect(leptos.keys).toEqual(["Bearer sk-1"])
      expect(yield* providers.get(LEPTOS)).toMatchObject({
        name: "Leptos",
        settings: { baseURL: `${leptos.url}/v1`, apiKey: "sk-1" },
      })
    }),
  )

  it.live("takes over what each model can do, with a reasoning level to choose", () =>
    Effect.gen(function* () {
      const leptos = yield* server
      const models = yield* Model.Service
      SignIn.save({ url: leptos.url, key: "sk-1" })
      yield* start
      yield* eventually(names, (found) => found.length === 2)
      const [qwen, tiny] = [yield* models.get(LEPTOS, Model.ID.make("qwen:30b")), yield* models.get(LEPTOS, Model.ID.make("tiny"))]
      expect(qwen).toMatchObject({ capabilities: { tools: true, input: ["text", "image"] }, limit: { context: 65_536 } })
      expect(qwen?.variants?.map((one) => String(one.id))).toEqual(["none", "low", "medium", "high", "xhigh", "max"])
      expect(tiny).toMatchObject({ capabilities: { tools: false, input: ["text"] } })
    }),
  )

  it.live("drops the models when the key is refused or the user signs out, not when the server is away", () =>
    Effect.gen(function* () {
      const leptos = yield* server
      SignIn.save({ url: leptos.url, key: "sk-1" })
      yield* start
      yield* eventually(names, (found) => found.length === 2)

      // (every save is a new look: the same account while the server has trouble)
      leptos.state.status = 502
      SignIn.save({ url: leptos.url, key: "sk-1" })
      yield* eventually(Effect.sync(() => leptos.keys.length), (asked) => asked === 2)
      yield* Effect.promise(() => Bun.sleep(50))
      expect(yield* names).toHaveLength(2)

      leptos.state.status = 401
      SignIn.save({ url: leptos.url, key: "sk-1" })
      yield* eventually(names, (found) => found.length === 0)

      leptos.state.status = 200
      SignIn.save({ url: leptos.url, key: "sk-2" })
      yield* eventually(names, (found) => found.length === 2)
      SignIn.forget()
      yield* eventually(names, (found) => found.length === 0)
    }),
  )

  it.live("doesn't show the models of one server for another", () =>
    Effect.gen(function* () {
      const [first, second] = [yield* server, yield* server]
      second.state.status = 500
      SignIn.save({ url: first.url, key: "sk-1" })
      yield* start
      yield* eventually(names, (found) => found.length === 2)
      SignIn.save({ url: second.url, key: "sk-2" })
      yield* eventually(names, (found) => found.length === 0)
      expect(first.keys).toEqual(["Bearer sk-1"])
      expect(second.keys).toEqual(["Bearer sk-2"])
    }),
  )
})
