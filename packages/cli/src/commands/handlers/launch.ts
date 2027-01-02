import { Launch } from "@leptos/code/launch"
import { Effect } from "effect"
import { Commands } from "../commands"
import { Runtime } from "../../framework/runtime"

// (src/index.ts starts it before this, with the arguments as they were typed; this is what its help needs)
export default Runtime.handler(
  Commands.commands.launch,
  Effect.fn("cli.launch")(function* () {
    process.exitCode = yield* Effect.promise(() => Launch.launch(process.argv.slice(3)))
  }),
)
