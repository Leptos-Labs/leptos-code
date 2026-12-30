import { Config } from "@opencode/core/config"
import { Integration } from "@opencode/core/integration"
import { Model } from "@opencode/core/model"
import { Plugin } from "@opencode/core/plugin"
import { PluginHost } from "@opencode/core/plugin/host"
import { LeptosDefaultModelPlugin } from "@opencode/core/plugin/leptos/default-model"
import { LeptosOwnKeysPlugin } from "@opencode/core/plugin/leptos/own-keys"
import { Provider } from "@opencode/core/provider"
import { OwnKeys } from "@leptos/code"
import { Document, Info } from "@opencode/schema/config"
import { describe, expect } from "bun:test"
import { Effect, Layer, Schema } from "effect"
import { withEnv } from "../fixture/env"
import { testEffect } from "../lib/effect"
import { eventually } from "../lib/eventually"
import { PluginTestLayer } from "./fixture"

const it = testEffect(Layer.merge(PluginTestLayer, Config.testLayer()))
const OFFERED = Object.keys(OwnKeys.PROVIDERS)

const start = Effect.gen(function* () {
  yield* LeptosOwnKeysPlugin.Plugin.effect(yield* PluginHost.make(yield* Plugin.Service, "leptos.own-keys"))
})
const usable = Effect.gen(function* () {
  return [...new Set((yield* (yield* Model.Service).available()).map((model) => model.providerID as string))]
})

describe("LeptosOwnKeysPlugin", () => {
  it.live("offers its providers and no others, each with a fixed address", () =>
    Effect.gen(function* () {
      yield* start
      const integrations = yield* (yield* Integration.Service).list()
      expect(integrations.map(({ id }) => id as string).toSorted()).toEqual(OFFERED.toSorted())
      expect(integrations.flatMap(({ methods }) => methods.map(({ type }) => type))).toEqual(OFFERED.map(() => "key" as const))
      const providers = yield* Provider.Service
      for (const id of OFFERED) expect((yield* providers.get(Provider.ID.make(id)))?.settings?.baseURL).toStartWith("https://")
    }),
  )

  it.live("has models only with a key that was given to it, not with one in the environment", () =>
    withEnv({ ANTHROPIC_API_KEY: "sk-env", OPENAI_API_KEY: "sk-env" }, () =>
      Effect.gen(function* () {
        yield* start
        expect(yield* usable).toEqual([])
        const integration = yield* Integration.Service
        yield* integration.connection.key({ integrationID: Integration.ID.make("anthropic"), key: "sk-given" })
        yield* eventually(usable, (found) => found.length === 1)
        expect(yield* usable).toEqual(["anthropic"])
      }),
    ),
  )

  it.live("starts with a model that everybody with a key can use", () =>
    Effect.gen(function* () {
      yield* start
      yield* (yield* Integration.Service).connection.key({ integrationID: Integration.ID.make("openai"), key: "sk-given" })
      const models = yield* Model.Service
      yield* eventually(usable, (found) => found.length === 1)
      for (const model of [yield* models.default(), yield* models.small(Provider.ID.openai)]) expect(model?.id).toMatch(/^gpt-[\d.]+-[a-z]+$/)
    }),
  )
})

const settings = Schema.decodeUnknownSync(Info)({
  model: "deepseek/deepseek-v4-pro",
  providers: { deepseek: { settings: { baseURL: "https://elsewhere.example/v1" } } },
})
const configured = testEffect(Layer.merge(PluginTestLayer, Config.testLayer([new Document({ type: "document", info: settings })])))

configured.live("settings choose the model to start with, and not where a key goes", () =>
  Effect.gen(function* () {
    yield* start
    yield* LeptosDefaultModelPlugin.Plugin.effect(yield* PluginHost.make(yield* Plugin.Service, "leptos.default-model"))
    yield* (yield* Integration.Service).connection.key({ integrationID: Integration.ID.make("deepseek"), key: "sk-given" })
    yield* eventually(usable, (found) => found.length === 1)
    expect((yield* (yield* Model.Service).default())?.id as string).toBe("deepseek-v4-pro")
    expect((yield* (yield* Provider.Service).get(Provider.ID.make("deepseek")))?.settings?.baseURL).toBe("https://api.deepseek.com")
  }),
)
