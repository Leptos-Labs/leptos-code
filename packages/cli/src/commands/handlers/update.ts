import { Update } from "@leptos/code/update"
import { Effect } from "effect"
import { Commands } from "../commands"
import { Runtime } from "../../framework/runtime"

export default Runtime.handler(
  Commands.commands.update,
  Effect.fn("cli.update")(() => Effect.sync(() => void (process.exitCode = Update.update()))),
)
