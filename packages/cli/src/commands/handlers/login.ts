import { OwnKeys } from "@leptos/code/own-keys"
import { SignIn } from "@leptos/code/signin"
import { openUrl } from "@opencode/util/open"
import { Effect, Option } from "effect"
import { createInterface } from "node:readline/promises"
import { text } from "node:stream/consumers"
import { Commands } from "../commands"
import { Runtime } from "../../framework/runtime"
import { handlePromptErrors } from "../../ui/prompt"
import { secret } from "./auth/form"
import { createClient, loadIntegrations, location, request, resolveIntegration } from "./auth/shared"

const ask = async (known: string) => {
  const lines = createInterface({ input: process.stdin, output: process.stdout })
  process.stdout.write(`Type the address of your Leptos, or a provider to use your own API key:\n  ${Object.keys(OwnKeys.PROVIDERS).join(", ")}\n`)
  const answer = await lines.question(`Address or provider${known ? ` (${known})` : ""}: `)
  lines.close()
  return answer.trim() || known
}

const signIn = (address: string) =>
  Effect.tryPromise({
    try: async (signal) => {
      const url = SignIn.addressOf(address)
      const { code, page, finish } = await SignIn.start(url, signal)
      process.stdout.write(`Go to ${page} and type this code: ${code}\n`)
      void openUrl(page).catch(() => {})
      SignIn.save({ url, key: await finish() })
      process.stdout.write(`Signed in to ${url}\n`)
    },
    catch: (cause) => (cause instanceof Error ? cause : new Error(String(cause))),
  })

const saveKey = Effect.fn("cli.login.key")(function* (id: string) {
  const client = yield* createClient()
  const provider = yield* resolveIntegration(yield* loadIntegrations(client), id)
  // (never an argument: those stay in the history of the shell)
  const key = (process.stdin.isTTY ? yield* secret(`Your ${provider.name} API key`) : yield* request(() => text(process.stdin))).trim()
  if (!key) return yield* Effect.fail(new Error("There was no key"))
  const { problem } = yield* request(() => client.rpc(OwnKeys.Definition).check({ provider: id, key }, { location }))
  if (problem) return yield* Effect.fail(new Error(problem))
  yield* request((signal) => client.integration.connect.key({ integrationID: id, key, location }, { signal }))
  process.stdout.write(`${provider.name} is ready\n`)
})

export default Runtime.handler(
  Commands.commands.login,
  Effect.fn("cli.login")(function* (input) {
    const where = Option.getOrUndefined(input.where) ?? (yield* request(() => ask(SignIn.account()?.url ?? "")))
    const provider = OwnKeys.providerOf(where)
    yield* provider ? saveKey(provider).pipe(handlePromptErrors) : signIn(where)
  }),
)
