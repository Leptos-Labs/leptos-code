export * as LeptosRemotePlugin from "./leptos-remote.js"

import { remotePlugin } from "@leptos/code/remote/plugin"
import { Effect } from "effect"
import { LocationLifecycle } from "../location-lifecycle.js"
import { Session } from "../session.js"

/** /rc, with what it needs of a session beyond what plugins get. */
export const Plugin = remotePlugin(
  Effect.gen(function* () {
    const sessions = yield* Session.Service
    const lifecycle = yield* LocationLifecycle.Service
    return {
      keep: lifecycle.retain,
      messages: (sessionID, limit) =>
        sessions.messages({ sessionID, limit, order: "desc" }).pipe(Effect.map((messages) => messages.toReversed())),
      message: (sessionID, messageID) => sessions.message({ sessionID, messageID }),
      inbox: sessions.inbox,
      isRunning: (sessionID) => sessions.active.pipe(Effect.map((active) => active.has(sessionID))),
      takeBack: (sessionID, messageID) => sessions.revert.stage({ sessionID, messageID }),
      putBack: sessions.revert.clear,
      fork: (sessionID) => sessions.fork({ sessionID }),
    }
  }),
)
