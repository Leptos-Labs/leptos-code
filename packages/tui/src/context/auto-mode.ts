import { Mode } from "@leptos/code/mode"
import type { LocationRef } from "@opencode/client"
import { createEffect, createSignal, onCleanup } from "solid-js"
import { createStore } from "solid-js/store"
import { useToast } from "../ui/toast"
import { useArgs } from "./args"
import { useClient } from "./client"
import { useData } from "./data"

/**
 * Auto mode: the server goes on without asking where a check finds nothing wrong. The server has the mode of every
 * session and decides; this only shows it and switches it. Before there is a session it waits for the first one.
 */
export function createAutoMode(activeSessionID: () => string | undefined) {
  const client = useClient()
  const data = useData()
  const toast = useToast()
  const args = useArgs()
  const rpc = client.api.rpc(Mode.Definition)
  const [known, setKnown] = createStore<Record<string, boolean | undefined>>({})
  const [next, setNext] = createSignal(Boolean(args.auto))
  let isForOpened = Boolean(args.auto && (args.continue || args.sessionID))

  const options = (sessionID: string, location?: LocationRef) => ({
    location: location ?? data.session.get(sessionID)?.location ?? data.location.default(),
  })
  // An answer that was under way when the mode was set says how it was before.
  const changes = new Map<string, number>()
  const note = (sessionID: string, auto: boolean) => {
    changes.set(sessionID, (changes.get(sessionID) ?? 0) + 1)
    setKnown(sessionID, auto)
  }
  // (a server that just started may need a moment)
  const load = (sessionID: string, tries = 5): Promise<unknown> => {
    const before = changes.get(sessionID)
    return rpc.get({ sessionID }, options(sessionID)).then(
      ({ auto }) => {
        if (changes.get(sessionID) === before) setKnown(sessionID, auto)
      },
      () =>
        tries > 1
          ? new Promise((resolve) => setTimeout(resolve, 1000)).then(() => load(sessionID, tries - 1))
          : undefined,
    )
  }
  const tell = (sessionID: string, auto: boolean, location?: LocationRef) => {
    note(sessionID, auto)
    return rpc.set({ sessionID, auto }, options(sessionID, location)).catch((error) => {
      void load(sessionID)
      throw error
    })
  }

  createEffect(() => {
    const sessionID = activeSessionID()
    if (!sessionID) return
    if (isForOpened) {
      isForOpened = false
      setNext(false)
      void tell(sessionID, true).catch(toast.error)
      return
    }
    if (known[sessionID] === undefined) void load(sessionID)
  })
  onCleanup(
    rpc.events.on("changed", (event) => {
      for (const sessionID of Object.keys(known)) void load(sessionID)
      note(event.data.sessionID, event.data.auto)
    }),
  )
  // (a server that was started again has every session ask as always)
  onCleanup(client.event.on("server.connected", () => Object.keys(known).forEach((sessionID) => void load(sessionID))))

  return {
    isOn: (sessionID = activeSessionID()) => (sessionID ? known[sessionID] === true : next()),
    set(auto: boolean, sessionID = activeSessionID()) {
      if (!sessionID) return void setNext(auto)
      if (Boolean(known[sessionID]) !== auto) void tell(sessionID, auto).catch(toast.error)
    },
    /** For a session that is being made: what was chosen before it goes with it, and not with the one after. */
    begin(sessionID: string, location?: LocationRef) {
      const auto = next()
      setNext(false)
      note(sessionID, auto)
      return async () => {
        if (auto) await tell(sessionID, true, location)
      }
    },
  }
}
