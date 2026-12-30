import { Rpc } from "@opencode/plugin/rpc"
import { Schema } from "effect"

const io = Schema.toStandardSchemaV1
const Of = Schema.Struct({ sessionID: Schema.String })

export interface Shared extends Schema.Schema.Type<typeof Shared> {}
export const Shared = Schema.Struct({
  state: Schema.Literals(["off", "connecting", "on"]),
  /** The session's page on the website, once there is one. */
  url: Schema.String,
  /** Why it is off, or why it takes long. */
  why: Schema.String,
})

/** Sharing a session with the website of the Leptos server: the screen turns it on and off, the plugin does it. */
export const Remote = Rpc.define({
  id: "leptos.remote",
  methods: {
    get: { input: io(Of), output: io(Shared) },
    start: { input: io(Schema.Struct({ sessionID: Schema.String, name: Schema.String })), output: io(Shared) },
    stop: { input: io(Of), output: io(Shared) },
  },
  events: {
    changed: { schema: io(Schema.Struct({ sessionID: Schema.String, ...Shared.fields })) },
  },
})
