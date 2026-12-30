import { Remote, type Shared } from "@leptos/code/remote/rpc"
import { Plugin } from "@opencode/plugin/tui"
import { createEffect, createMemo, createSignal, on, onCleanup, Show } from "solid-js"
import { createStore, reconcile } from "solid-js/store"

const HELP = "There you can read along, send messages and allow what it asks, from any device where you are signed in."

/** /rc: this session on the website of your Leptos. The service does it (packages/leptos/src/remote), this is its switch. */
export default Plugin.define({
  id: "leptos.remote",
  setup(context) {
    const [shared, setShared] = createStore<Record<string, Shared | undefined>>({})
    const rpc = context.client.rpc(Remote)
    const at = (sessionID: string) => {
      const directory = context.data.session.get(sessionID)?.location.directory
      return directory ? { location: { directory } } : undefined
    }
    const isOpen = (sessionID: string) => {
      const route = context.ui.router.current()
      return route.type === "session" && context.data.session.root(route.sessionID) === sessionID
    }
    // An event that comes in while an answer is on its way is newer than that answer.
    const news = new Map<string, number>()
    const newsOf = (sessionID: string) => news.get(sessionID) ?? 0
    const keep = (sessionID: string, next: Shared) => {
      news.set(sessionID, newsOf(sessionID) + 1)
      setShared(sessionID, reconcile({ ...next }))
    }
    const answered = async (sessionID: string, answer: Promise<Shared>) => {
      const before = newsOf(sessionID)
      const next = await answer
      if (newsOf(sessionID) === before) keep(sessionID, next)
      return next
    }
    const load = (sessionID: string) => answered(sessionID, rpc.get({ sessionID }, at(sessionID))).catch(() => undefined)
    const say = (message: string, variant: "info" | "success" | "warning" | "error" = "info", duration = 6000) =>
      context.ui.toast.show({ message, variant, duration })
    const failed = (error: unknown) => say(error instanceof Error ? error.message : String(error), "error")

    const asked = new Set<string>()
    const listen = () =>
      rpc.events.on("changed", ({ data: { sessionID, ...next } }) => {
        keep(sessionID, next)
        if (next.state === "connecting") return
        const isNew = asked.delete(sessionID)
        if (next.state === "on" && isNew) say(`On the website now: ${next.url}\n${HELP}`, "success", 12_000)
        if (next.state === "off" && next.why && isOpen(sessionID)) say(`Not on the website: ${next.why}`, "warning")
      })
    let unlisten = listen()
    onCleanup(() => unlisten())

    const start = async (sessionID: string, name: string) => {
      asked.add(sessionID)
      const next = await answered(sessionID, rpc.start({ sessionID, name }, at(sessionID)))
      if (next.state !== "off") return
      asked.delete(sessionID)
      say(`Not on the website: ${next.why}`, "warning")
    }
    const stop = async (sessionID: string) => {
      await answered(sessionID, rpc.stop({ sessionID }, at(sessionID)))
      say("No longer on the website.")
    }
    const rename = async (sessionID: string, name: string) => {
      const title = name.trim()
      if (title) await context.client.session.update({ sessionID, title })
    }
    const choose = async (sessionID: string) => {
      const now = shared[sessionID]
      const picked = await context.ui.dialog.select<"rename" | "stop">({
        title: now?.state === "on" ? `On the website: ${now.url}` : `Connecting to the website${now?.why ? ` (${now.why})` : ""}`,
        options: [
          { title: "Rename", value: "rename", description: "give the session another name" },
          { title: "Stop", value: "stop", description: "take it off the website" },
        ],
      })
      if (picked === "stop") return stop(sessionID)
      if (picked !== "rename") return
      const name = await context.ui.dialog.prompt({ title: "Name", value: context.data.session.get(sessionID)?.title })
      if (name) await rename(sessionID, name)
    }
    const run = async (name = "") => {
      const route = context.ui.router.current()
      if (route.type !== "session") return say("Send a first message, then /rc puts the session on the website.", "warning")
      const sessionID = context.data.session.root(route.sessionID)
      await load(sessionID)
      if ((shared[sessionID]?.state ?? "off") === "off") return start(sessionID, name)
      return name.trim() ? rename(sessionID, name) : choose(sessionID)
    }

    context.ui.slot({
      append: "app",
      render() {
        context.keymap.layer(() => ({
          mode: "global",
          commands: [
            {
              id: "leptos.remote",
              title: "Follow on the website",
              description: "Follow and steer this session from the Leptos website",
              group: "Session",
              palette: true,
              slash: { name: "rc", aliases: ["remote-control", "remote"], arguments: true },
              run: (input) => void run(input).catch(failed),
            },
          ],
        }))
        return null
      },
    })

    context.ui.slot({
      append: "prompt.footer.status",
      render: (input) => {
        const [isHovered, setHovered] = createSignal(false)
        const root = createMemo(() => input.sessionID && context.data.session.root(input.sessionID))
        const now = createMemo(() => shared[root() || ""])
        createEffect(on([root, () => context.data.session.get(root() || "")?.location.directory], ([id]) => id && void load(id)))
        return (
          <Show when={now()?.state === "on" || now()?.state === "connecting"}>
            <box
              flexShrink={0}
              onMouseOver={() => setHovered(true)}
              onMouseOut={() => setHovered(false)}
              onMouseUp={() => void choose(root()!).catch(failed)}
            >
              <text fg={isHovered() ? context.theme.text.base : now()?.state === "on" ? context.theme.text.feedback.success.base : context.theme.text.muted} wrapMode="none">
                {now()?.state === "on" ? "● website" : "○ website…"}
              </text>
            </box>
          </Show>
        )
      },
    })
    // (the service that restarted took the line for its events with it)
    onCleanup(
      context.data.on("server.connected", () => {
        unlisten()
        unlisten = listen()
        for (const sessionID of Object.keys(shared)) void load(sessionID)
      }),
    )
  },
})
