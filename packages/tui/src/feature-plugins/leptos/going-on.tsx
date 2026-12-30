import { uptime } from "node:os"
import { GoingOn } from "@leptos/code/going-on"
import { Plugin } from "@opencode/plugin/tui"
import { createEffect, createMemo, on } from "solid-js"
import { useArgs } from "../../context/args"
import { useTuiPaths } from "../../context/runtime"

type Terminals = Record<string, GoingOn.Terminal>

function isAlive(pid: number) {
  if (pid === process.pid) return true
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM"
  }
}

/**
 * The service goes on with a turn when a terminal closes, and takes it up again after it was stopped itself. This only
 * remembers what was at work here, so that the next start in this folder shows it at once.
 */
function LeftOpen(props: { context: Plugin.Context }) {
  const { ui, storage } = props.context
  const folder = useTuiPaths().cwd
  const args = useArgs()
  const own = `${process.pid}-${Date.now().toString(36)}`
  const [terminals, update] = storage.store<{ open: Terminals }>("left-open", { initial: { open: {} } })
  const save = (mutation: (open: Terminals) => void) =>
    void update((draft) => mutation((draft.open ??= {}))).catch((error) => console.error("Failed to keep what is at work", error))

  const about = { now: Date.now(), booted: Date.now() - uptime() * 1000, isAlive }
  const left = GoingOn.leftIn(folder, terminals.open ?? {}, about)
  const gone = GoingOn.ended(terminals.open ?? {}, about).filter(({ one }) => !one || one.folder === folder || GoingOn.isTooOld(one.at, about.now))
  if (gone.length) save((open) => gone.forEach(({ key }) => delete open[key]))
  const isPlain = !args.prompt && !args.continue && !args.sessionID && !args.newSessionID
  const back = left.find((id) => ui.tabs.list().some(({ sessionID }) => sessionID === id))
  if (back && isPlain && ui.router.current().type === "home") ui.tabs.focus(back)

  const busy = createMemo(() =>
    ui.tabs
      .list()
      .filter((tab) => tab.busy)
      .toSorted((a, b) => Number(b.active) - Number(a.active))
      .map(({ sessionID }) => sessionID)
      .join(" "),
  )
  createEffect(
    on(
      busy,
      (ids) => {
        save((open) => {
          if (ids) open[own] = { pid: process.pid, at: Date.now(), folder, busy: ids.split(" ") }
          else delete open[own]
        })
      },
      { defer: true },
    ),
  )
  return null
}

export default Plugin.define({
  id: "leptos.going-on",
  setup(context) {
    context.ui.slot({ append: "app", render: () => <LeftOpen context={context} /> })
  },
})
