import { OwnKeys } from "@leptos/code/own-keys"
import { Launch } from "@leptos/code/launch"
import { SignIn } from "@leptos/code/signin"
import { Effect, Option } from "effect"
import { Commands } from "../commands"
import { Runtime } from "../../framework/runtime"
import { createClient, loadIntegrations, request, resolveIntegration } from "./auth/shared"

const forgetKeys = Effect.fn("cli.logout.key")(function* (id: string) {
  const client = yield* createClient()
  const provider = yield* resolveIntegration(yield* loadIntegrations(client), id)
  const keys = provider.connections.filter((connection) => connection.type === "credential")
  yield* Effect.forEach(keys, ({ id }) => request(() => client.credential.remove({ credentialID: id })), { discard: true })
  process.stdout.write(keys.length ? `Signed out of ${provider.name}\n` : `There was no key for ${provider.name}\n`)
})

export default Runtime.handler(
  Commands.commands.logout,
  Effect.fn("cli.logout")(function* (input) {
    const where = Option.getOrUndefined(input.provider)
    if (where === undefined) {
      SignIn.forget()
      Launch.forgetKey()
      process.stdout.write("Signed out of Leptos\n")
      return
    }
    const provider = OwnKeys.providerOf(where)
    if (!provider) return yield* Effect.fail(new Error(`"${where}" is not a provider with your own key: ${Object.keys(OwnKeys.PROVIDERS).join(", ")}`))
    yield* forgetKeys(provider)
  }),
)
