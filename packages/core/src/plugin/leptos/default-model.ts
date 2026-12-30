export * as LeptosDefaultModelPlugin from "./default-model.js"

import { define } from "@opencode/plugin/effect/plugin"
import { Effect } from "effect"
import { Config } from "../../config.js"
import { ConfigEntryObserver } from "../../config/plugin/entry-observer.js"

/**
 * The `model` setting. In OpenCode it is a part of the plugin that also reads providers from the settings; that one
 * is left out, because it lets a repository change where a key goes.
 */
export const Plugin = define({
  id: "leptos.default-model",
  effect: Effect.fn(function* (ctx) {
    const config = yield* Config.Service
    const loaded = yield* ConfigEntryObserver.observe(config, ctx.event, ctx.model.reload())
    yield* ctx.model.transform((models) => {
      const chosen = Config.latest(loaded.entries, "model")
      if (chosen) models.default.set(chosen.providerID, chosen.model)
    })
  }),
})
