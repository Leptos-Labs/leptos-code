import { Rpc } from "@opencode/plugin/rpc"
import { Schema } from "effect"

const io = Schema.toStandardSchemaV1
const Empty = Schema.Struct({})

/** What the screen asks of the Leptos plugin in the server. */
export const Leptos = Rpc.define({
  id: "leptos",
  methods: {
    status: {
      input: io(Empty),
      output: io(Schema.Struct({ url: Schema.String, signedIn: Schema.Boolean, problem: Schema.String, models: Schema.Number })),
    },
    signIn: {
      input: io(Schema.Struct({ address: Schema.String })),
      output: io(Schema.Struct({ code: Schema.String, page: Schema.String, problem: Schema.String })),
    },
    signOut: { input: io(Empty), output: io(Empty) },
    stopSignIn: { input: io(Empty), output: io(Empty) },
  },
  events: {
    signedIn: { schema: io(Schema.Struct({ url: Schema.String, problem: Schema.String })) },
  },
})
