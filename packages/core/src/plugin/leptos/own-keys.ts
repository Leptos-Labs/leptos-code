export * as LeptosOwnKeysPlugin from "./own-keys.js"

import { OwnKeys } from "@leptos/code"
import { define } from "@opencode/plugin/effect/plugin"
import { Integration } from "@opencode/schema/integration"
import { Effect } from "effect"
import { ModelsDev } from "../../models-dev.js"
import { snapshots } from "../models-dev.js"

// Not for coding, and most accounts can't use them. The newest model is the one that somebody starts with.
const SPECIAL = /healthcare|deep-research/

/**
 * Providers that people have a key of their own for, so Leptos Code also works without a Leptos. Their addresses and
 * models are the ones built in: no repository can change where a key goes. A key only counts once it was given to
 * /login: one in the environment is there for something else.
 */
export const Plugin = define({
  id: "leptos.own-keys",
  effect: Effect.fn(function* (ctx) {
    const known = new Map(snapshots(yield* (yield* ModelsDev.Service).get()).map((provider) => [provider.info.id as string, provider]))
    const offered = Object.keys(OwnKeys.PROVIDERS).flatMap((id) => known.get(id) ?? [])

    yield* ctx.integration.transform((integrations) => {
      for (const { info } of offered) {
        const integrationID = Integration.ID.make(info.id)
        integrations.update(integrationID, (integration) => (integration.name = info.name))
        integrations.method.update({ integrationID, method: { type: "key" } })
      }
    })
    yield* ctx.provider.transform((providers) => {
      for (const { info, models } of offered) providers.add({ info: { ...info, integrationID: Integration.ID.make(info.id) }, models: models.filter(({ id }) => !SPECIAL.test(id)) })
    })
    yield* ctx.rpc
      .register(OwnKeys.Definition, {
        check: ({ provider, key }) =>
          Effect.promise(async () => {
            const info = offered.find(({ info }) => info.id === provider)?.info
            const baseURL = info?.settings?.baseURL
            return { problem: info && typeof baseURL === "string" ? await OwnKeys.problemOf({ id: info.id, name: info.name, baseURL }, key) : "" }
          }),
      })
      .pipe(Effect.orDie)
  }),
})
