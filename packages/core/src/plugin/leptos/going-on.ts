export * as LeptosGoingOnPlugin from "./going-on.js"

import { GoingOn } from "@leptos/code/going-on"
import { define } from "@opencode/plugin/effect/plugin"
import type { Plugin as PluginDefinition } from "@opencode/plugin/effect/plugin"
import { Effect, type Scope } from "effect"
import { Session } from "../../session.js"

/** Tells a model whose turn was cut off, and goes on now, what may have happened meanwhile. */
export const Plugin: PluginDefinition<Session.Service | Scope.Scope> = define({
  id: "leptos.going-on",
  effect: Effect.fn(function* (ctx) {
    const sessions = yield* Session.Service
    yield* ctx.session.hook("experimental.step", (event) =>
      Effect.gen(function* () {
        const [last] = yield* sessions.messages({ sessionID: event.sessionID, type: "synthetic", order: "desc", limit: 1 })
        if (last?.type !== "synthetic" || last.metadata?.notice !== "restart") return
        event.messages.push({ text: GoingOn.GOES_ON, metadata: { source: "going-on" } })
      }).pipe(Effect.catchCause((cause) => Effect.logWarning("couldn't tell the model that it goes on", { cause }))),
    )
  }),
})
