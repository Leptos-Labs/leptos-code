import { SignIn } from "@leptos/code/signin"
import { openUrl } from "@opencode/util/open"
import { Effect, Option } from "effect"
import { createInterface } from "node:readline/promises"
import { Commands } from "../commands"
import { Runtime } from "../../framework/runtime"

const ask = async (known: string) => {
  const lines = createInterface({ input: process.stdin, output: process.stdout })
  const answer = await lines.question(`Address of your Leptos${known ? ` (${known})` : ""}: `)
  lines.close()
  return answer.trim() || known
}

export default Runtime.handler(Commands.commands.login, (input) =>
  Effect.tryPromise({
    try: async (signal) => {
      const address = Option.getOrUndefined(input.address) ?? (await ask(SignIn.account()?.url ?? ""))
      const url = SignIn.addressOf(address)
      const { code, page, finish } = await SignIn.start(url, signal)
      process.stdout.write(`Go to ${page} and type this code: ${code}\n`)
      void openUrl(page).catch(() => {})
      SignIn.save({ url, key: await finish() })
      process.stdout.write(`Signed in to ${url}\n`)
    },
    catch: (cause) => (cause instanceof Error ? cause : new Error(String(cause))),
  }),
)
