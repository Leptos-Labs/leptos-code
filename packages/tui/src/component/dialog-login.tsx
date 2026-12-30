import { OwnKeys } from "@leptos/code/own-keys"
import { Leptos } from "@leptos/code/rpc"
import type { IntegrationInfo } from "@opencode/client"
import { openUrl } from "@opencode/util/open"
import { TextAttributes } from "@opentui/core"
import { createMemo, createResource, createSignal, onCleanup, onMount, Show } from "solid-js"
import { useClient } from "../context/client"
import { useData } from "../context/data"
import { useLocation } from "../context/location"
import { useTheme } from "../context/theme"
import { DialogFooter, DialogHeader, DialogLayout, useDialog } from "../ui/dialog"
import { DialogPrompt } from "../ui/dialog-prompt"
import { DialogSelect } from "../ui/dialog-select"
import { useToast } from "../ui/toast"
import { errorMessage } from "../util/error"
import { connectionSummary, credentialConnections, manageConnections, syncCatalog } from "./dialog-integration"
import { DialogModel } from "./dialog-model"
import { Spinner } from "./spinner"

const withoutScheme = (url: string) => url.replace(/^https:\/\//, "")

const LEPTOS = "leptos"

/** What /login and /logout know: the address of the Leptos somebody is signed in to, and the providers that take a key. */
function useSignIns() {
  const client = useClient()
  const data = useData()
  const current = useLocation()
  const location = current.ref ?? data.location.default()
  const leptos = client.api.rpc(Leptos)
  const [address] = createResource(() =>
    leptos.status({}, { location }).then(({ url, signedIn }) => (signedIn ? withoutScheme(url) : ""), () => ""),
  )
  const providers = createMemo(() => {
    const known = new Map((data.location.integration.list(location) ?? []).map((one) => [one.id, one]))
    return Object.keys(OwnKeys.PROVIDERS).flatMap((id) => known.get(id) ?? [])
  })
  return { client, data, location, leptos, address, providers }
}

/** Where the models come from: a Leptos server, or a provider that you have a key of your own for. */
export function DialogLogin() {
  const dialog = useDialog()
  const theme = useTheme().surface("dialog")
  const { location, address, providers } = useSignIns()
  const tick = (is: boolean) => (is ? () => <text fg={theme.text.feedback.success.base}>✓</text> : undefined)
  const pick = (provider: IntegrationInfo) => {
    const add = () => dialog.replace(() => <DialogKey provider={provider} />)
    if (!credentialConnections(provider).length) return add()
    manageConnections([provider], [{ integration: provider, method: { type: "key" } }], location, dialog, undefined, add)
  }
  return (
    <DialogSelect<string>
      title="Where do your models come from?"
      options={[
        {
          value: LEPTOS,
          title: "Leptos",
          description: "the models of a Leptos server",
          footer: address() || undefined,
          category: "With an account",
          gutter: tick(!!address()),
          onSelect: () => dialog.replace(() => <DialogLeptos />),
        },
        ...providers().map((provider) => ({
          value: provider.id,
          title: provider.name,
          searchText: [provider.id, ...OwnKeys.PROVIDERS[provider.id]].join(" "),
          footer: connectionSummary(provider) || undefined,
          category: "With your own API key",
          gutter: tick(provider.connections.length > 0),
          onSelect: () => pick(provider),
        })),
      ]}
    />
  )
}

function DialogKey(props: { provider: IntegrationInfo }) {
  const { client, data, location } = useSignIns()
  const dialog = useDialog()
  const toast = useToast()
  const theme = useTheme().surface("dialog")
  const [busy, setBusy] = createSignal(false)
  const [problem, setProblem] = createSignal("")
  const use = async (text: string) => {
    const key = text.trim()
    if (!key) return
    setBusy(true)
    setProblem("")
    try {
      const integrationID = props.provider.id
      const { problem } = await client.api.rpc(OwnKeys.Definition).check({ provider: integrationID, key }, { location })
      if (problem) return void setProblem(problem)
      await client.api.integration.connect.key({ integrationID, location: { directory: location.directory }, key })
      await syncCatalog(location, data)
      toast.show({ message: `${props.provider.name} is ready`, variant: "success" })
      dialog.replace(() => <DialogModel />)
    } catch (error) {
      setProblem(errorMessage(error))
    } finally {
      setBusy(false)
    }
  }
  return (
    <DialogPrompt title={`Your ${props.provider.name} key`} placeholder="paste your API key" busy={busy()} busyText="checking the key" onConfirm={(key) => void use(key)}
      description={() => (
        <Show when={problem()} fallback={<text fg={theme.text.muted} wrapMode="word">{props.provider.name} bills you for what you use. The key stays on this computer.</text>}>
          <text fg={theme.text.feedback.error.base}>{problem()}</text>
        </Show>
      )} />
  )
}

/** /logout. Asks which one when there is a choice. */
export function DialogLogout() {
  const dialog = useDialog()
  const toast = useToast()
  const { client, data, location, leptos, address, providers } = useSignIns()
  const over = async (name: string, away: () => Promise<unknown>) => {
    dialog.clear()
    try {
      await away()
      await syncCatalog(location, data)
      toast.show({ message: `Signed out of ${name}`, variant: "success" })
    } catch (error) {
      toast.show({ message: errorMessage(error), variant: "error" })
    }
  }
  const options = createMemo(() => [
    ...(address()
      ? [{ value: LEPTOS, title: "Leptos", footer: address(), onSelect: () => void over("Leptos", () => leptos.signOut({}, { location })) }]
      : []),
    ...providers().flatMap((provider) => {
      const keys = credentialConnections(provider)
      const away = () => Promise.all(keys.map(({ id }) => client.api.credential.remove({ credentialID: id })))
      return keys.length ? [{ value: provider.id, title: provider.name, footer: keys.length > 1 ? `${keys.length} keys` : "your key", onSelect: () => void over(provider.name, away) }] : []
    }),
  ])
  return (
    <Show when={address() !== undefined}>
      <DialogSelect<string> title="Sign out of" options={options()} emptyView={<text>  You aren't signed in to anything.</text>} />
    </Show>
  )
}

/** Signing in to a Leptos server: its address, then a code to type on its website. */
function DialogLeptos(props: { address?: string }) {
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
    <Show when={props.text} fallback={<text fg={theme.text.muted}>You need an account on that server.</text>}>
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
        return dialog.replace(() => <DialogLeptos address={props.address} />)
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
