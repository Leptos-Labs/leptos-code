import { Leptos } from "@leptos/code/rpc"
import { openUrl } from "@opencode/util/open"
import { TextAttributes } from "@opentui/core"
import { createSignal, onCleanup, onMount, Show } from "solid-js"
import { useClient } from "../context/client"
import { useData } from "../context/data"
import { useTheme } from "../context/theme"
import { DialogFooter, DialogHeader, DialogLayout, useDialog } from "../ui/dialog"
import { DialogPrompt } from "../ui/dialog-prompt"
import { useToast } from "../ui/toast"
import { errorMessage } from "../util/error"
import { DialogModel } from "./dialog-model"
import { Spinner } from "./spinner"

const withoutScheme = (url: string) => url.replace(/^https:\/\//, "")

/** Signing in to a Leptos server: its address, then a code to type on its website. */
export function DialogLogin(props: { address?: string }) {
  const client = useClient()
  const data = useData()
  const dialog = useDialog()
  const toast = useToast()
  const leptos = client.api.rpc(Leptos)
  const [known, setKnown] = createSignal(props.address)
  const [busy, setBusy] = createSignal(false)
  const [problem, setProblem] = createSignal("")

  onMount(() => {
    if (known() !== undefined) return
    leptos.status({}, { location: data.location.default() }).then(({ url }) => setKnown(withoutScheme(url)), () => setKnown(""))
  })
  const begin = async (address: string) => {
    if (!address.trim()) return
    setBusy(true)
    setProblem("")
    try {
      const { code, page, problem } = await leptos.signIn({ address }, { location: data.location.default() })
      if (problem) return void setProblem(problem)
      dialog.replace(() => <DialogCode code={code} page={page} address={address} />)
      void openUrl(page).catch(() => {})
    } catch (error) {
      toast.show({ title: "Couldn't sign in", message: errorMessage(error), variant: "error" })
    } finally {
      setBusy(false)
    }
  }
  return (
    <Show when={known() !== undefined}>
      <DialogPrompt title="Sign in to Leptos" placeholder="the address of your Leptos, like leptos.example.com" value={known()}
        busy={busy()} busyText="asking for a code" onConfirm={(address) => void begin(address)}
        description={() => <Problem text={problem()} />} />
    </Show>
  )
}

function Problem(props: { text: string }) {
  const theme = useTheme().surface("dialog")
  return (
    <Show when={props.text} fallback={<text fg={theme.text.muted}>All models come from your own Leptos server.</text>}>
      <text fg={theme.text.feedback.error.base}>{props.text}</text>
    </Show>
  )
}

function DialogCode(props: { code: string; page: string; address: string }) {
  const client = useClient()
  const data = useData()
  const dialog = useDialog()
  const toast = useToast()
  const theme = useTheme().surface("dialog")
  const leptos = client.api.rpc(Leptos)
  let over = false
  onCleanup(
    leptos.events.on("signedIn", ({ data: { problem } }) => {
      over = true
      if (problem) {
        toast.show({ title: "Couldn't sign in", message: problem, variant: "error" })
        return dialog.replace(() => <DialogLogin address={props.address} />)
      }
      toast.show({ message: `Signed in to ${withoutScheme(props.address)}`, variant: "success" })
      dialog.replace(() => <DialogModel />)
    }),
  )
  onCleanup(() => over || void leptos.stopSignIn({}, { location: data.location.default() }).catch(() => {}))
  const actions = { primary: [{ title: "open the page", key: "enter", onTrigger: () => void openUrl(props.page).catch(() => {}) }] }
  return (
    <DialogLayout header={<DialogHeader title="Sign in to Leptos" />} footer={{ actions }} legacyFooter={<DialogFooter actions={actions} />}>
      <box gap={1}>
        <text fg={theme.text.muted} wrapMode="word">
          Go to <span style={{ fg: theme.text.base }}>{props.page}</span> and type this code:
        </text>
        <text fg={theme.text.base} attributes={TextAttributes.BOLD}>
          {props.code}
        </text>
        <Spinner>waiting for you there</Spinner>
      </box>
    </DialogLayout>
  )
}
