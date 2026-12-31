export * as LeptosAutoPlugin from "./leptos-auto.js"

import { Auto } from "@leptos/code"
import { define } from "@opencode/plugin/effect/plugin"
import { Effect } from "effect"
import { RipgrepBinary } from "../ripgrep/binary.js"
import { Session } from "../session.js"
import type { SessionMessage } from "../session/message.js"
import { originKey } from "../tool/plugin/cross-session.js"

const PAGE = 50
const MOST_PAGES = 20

const isTyped = (metadata: Record<string, unknown> | undefined) => !metadata?.[originKey] && !metadata?.goalID

/** What needs a question, and auto mode. Plugins only see a session since its last summary; this gives all of it. */
export const Plugin = define({
  id: "leptos.auto",
  effect: Effect.fn(function* (ctx) {
    const sessions = yield* Session.Service
    const ripgrep = yield* RipgrepBinary.Service
    yield* ripgrep.installed.pipe(
      Effect.map((file) => Auto.setRgOfCommands(file)),
      Effect.forkScoped,
    )
    const said = Effect.fn("LeptosAuto.said")(function* (sessionID: Session.ID) {
      const typed: string[] = []
      let cursor: SessionMessage.ID | undefined
      for (let page = 0; page < MOST_PAGES; page++) {
        const messages = yield* sessions.messages({
          sessionID,
          order: "desc",
          limit: PAGE,
          cursor: cursor ? { id: cursor, direction: "next" } : undefined,
        })
        for (const message of messages)
          if (message.type === "user" && isTyped(message.metadata)) typed.unshift(message.text)
        if (messages.length < PAGE) break
        cursor = messages.at(-1)!.id
      }
      const waiting = (yield* sessions.inbox(sessionID)).flatMap((item) =>
        item.type === "user" && isTyped(item.payload.metadata) ? [item.payload.text] : [],
      )
      return [...typed, ...waiting]
    }, Effect.orDie)
    yield* Auto.plugin(ctx, { said })
  }),
})
