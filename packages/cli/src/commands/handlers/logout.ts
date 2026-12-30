import { SignIn } from "@leptos/code/signin"
import { Effect } from "effect"
import { Commands } from "../commands"
import { Runtime } from "../../framework/runtime"

export default Runtime.handler(Commands.commands.logout, () =>
  Effect.sync(() => {
    SignIn.forget()
    process.stdout.write("Signed out\n")
  }),
)
