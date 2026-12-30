export * as Mode from "./mode.js"

import { Rpc } from "@opencode/plugin/rpc"
import { Schema } from "effect"

const io = Schema.toStandardSchemaV1
const SessionID = Schema.Struct({ sessionID: Schema.String })
const State = Schema.Struct({ sessionID: Schema.String, auto: Schema.Boolean })
export const CheckModel = Schema.Struct({ providerID: Schema.String, id: Schema.String })
export type CheckModel = typeof CheckModel.Type
const Check = Schema.Struct({ model: Schema.NullOr(CheckModel) })

/** Auto mode of a session, for the screen. A session's helpers have the mode of the session that started them. */
export const Definition = Rpc.define({
  id: "leptos.mode",
  methods: {
    get: { input: io(SessionID), output: io(State) },
    set: { input: io(State), output: io(State) },
    /** The model that does the check. `null`: the one the session uses. */
    getCheck: { input: io(Schema.Struct({})), output: io(Check) },
    setCheck: { input: io(Check), output: io(Check) },
  },
  events: { changed: { schema: io(State) } },
})

// Only in memory, and shared by every folder that is open: a session that is opened again after the server stopped
// asks as always.
const on = new Set<string>()
const listeners = new Set<(sessionID: string, auto: boolean) => void>()

export const isAuto = (sessionID: string) => on.has(sessionID)

/** For the user's own screen only. */
export function set(sessionID: string, auto: boolean) {
  if (on.has(sessionID) === auto) return
  if (auto) on.add(sessionID)
  else on.delete(sessionID)
  for (const tell of listeners) tell(sessionID, auto)
}

/**
 * For anything that steers a session from elsewhere, like remote control: it may make a session ask again, but never
 * stop asking. So there is a way to turn auto mode off, and none to turn it on.
 */
export const turnOff = (sessionID: string) => set(sessionID, false)

export function watch(listener: (sessionID: string, auto: boolean) => void) {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}
