export * as LeptosTrustPlugin from "./leptos-trust.js"

import { Trust } from "@leptos/code"
import { define } from "@opencode/plugin/effect/plugin"
import { Global } from "@opencode/util/global"
import { Effect } from "effect"

/** Which folders the user trusts. config/discovery.ts leaves out the settings of the others. */
export const Plugin = define({
  id: "leptos.trust",
  effect: Effect.fn(function* (ctx) {
    const { data, home } = yield* Global.Service
    const here = () => Trust.leftOut(data, ctx.location.directory, home)
    yield* ctx.rpc
      .register(Trust.Definition, {
        leftOut: () => Effect.sync(() => ({ folders: here() })),
        trust: ({ folders }) =>
          Effect.sync(() => {
            // (only what is asked about here)
            const known = here().map(({ folder }) => folder)
            Trust.add(data, folders.filter((folder) => known.includes(folder)))
            return {}
          }),
      })
      .pipe(Effect.orDie)
  }),
})
