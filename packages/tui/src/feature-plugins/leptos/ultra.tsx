import { Ultra } from "@leptos/code/ultra"
import { Plugin } from "@opencode/plugin/tui"
import { createEffect, createSignal, on, onCleanup, Show, type Accessor } from "solid-js"

/** Whether ultracode is on in a session: asked when another session is shown or the server is back, then followed. */
function createUltra(context: Plugin.Context, sessionID: Accessor<string | undefined>) {
  const [shown, setShown] = createSignal<Ultra.Shown>()
  const rpc = context.client.rpc(Ultra.Definition)
  // (a change that comes in while it is asked is newer than the answer)
  const turn = { value: 0 }
  const load = (id: string) => {
    const mine = ++turn.value
    const directory = context.data.session.get(id)?.location.directory
    void rpc.get({ sessionID: id }, directory ? { location: { directory } } : undefined).then(
      (next) => {
        if (mine === turn.value && sessionID() === id) setShown(next)
      },
      () => undefined,
    )
  }
  onCleanup(
    rpc.events.on("changed", (event) => {
      if (event.data.sessionID !== sessionID()) return
      turn.value++
      const { shown: next } = event.data
      if (next.on && !shown()?.on)
        context.ui.toast.show({ message: "Ultracode is on: more time and tokens, helpers check the work" })
      if (!next.on && shown()?.on) context.ui.toast.show({ message: "Ultracode is off" })
      setShown(next)
    }),
  )
  onCleanup(
    context.data.on("server.connected", () => {
      const id = sessionID()
      if (id) load(id)
    }),
  )
  createEffect(
    on(sessionID, (id) => {
      setShown(undefined)
      if (id) load(id)
    }),
  )
  return shown
}

function UltraStatus(props: { context: Plugin.Context; sessionID?: string }) {
  const shown = createUltra(props.context, () => props.sessionID)
  return (
    <Show when={shown()?.on || shown()?.now}>
      <text fg={props.context.theme.text.feedback.info.base} wrapMode="none" flexShrink={0}>
        ◆ ultracode
        <Show when={shown()?.doing}>
          {(doing) => <span style={{ fg: props.context.theme.text.muted }}> · {doing()}</span>}
        </Show>
      </text>
    </Show>
  )
}

export default Plugin.define({
  id: "leptos.ultra",
  setup(context) {
    context.ui.slot({
      append: "prompt.footer.status",
      render: (props) => <UltraStatus context={context} sessionID={props.sessionID} />,
    })
  },
})
