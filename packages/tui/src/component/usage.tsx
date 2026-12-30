import type { ModelInfo, SessionMessageAssistant } from "@opencode/client"
import { GoRefusal } from "@opencode/schema/go-refusal"
import { createEffect, createMemo, For, onCleanup, Show } from "solid-js"
import { useData } from "../context/data"
import { Keymap } from "../context/keymap"
import { useLocal } from "../context/local"
import { useLocation } from "../context/location"
import { useTheme } from "../context/theme"
import { SplitBorder } from "../ui/border"
import { Link } from "../ui/link"
import { useToast } from "../ui/toast"
import {
  formatDollars,
  formatDay,
  formatReset,
  goActionLabel,
  goWindowName,
  modelUsage,
  goLimitLink,
  goLimitName,
  refusalReset,
  retryReset,
  servedByConsole,
  usageLevel,
  type ModelUsage,
} from "../util/usage-limits"

/**
 * The OpenCode Console limits on this location's models. Limits load once; `refresh` reloads them, since spend moves
 * with every request, and keeps showing the ones already loaded meanwhile.
 */
export function useUsageLimits() {
  const data = useData()
  const location = useLocation()
  const ref = () => location.ref ?? data.location.default()
  const providers = createMemo(() => new Map((data.location.provider.list(ref()) ?? []).map((item) => [item.id, item])))
  const info = () => data.location.usage.limits(ref())
  const usage = (model: ModelInfo) => {
    const value = info()
    return value ? modelUsage(value, model, providers().get(model.providerID)) : undefined
  }
  return {
    /** Undefined until loaded, and null when the location isn't signed in to OpenCode Console. */
    info,
    load: (refresh = false) => {
      if (refresh) data.location.usage.invalidate(ref())
      void data.location.usage.sync(ref()).catch(() => undefined)
    },
    models: () => data.location.model.list(ref()) ?? [],
    usage,
    /** The workspace's Go allowance, shown at the top of `/usage`. */
    go: () => info()?.go,
    served: (providerID: string) => servedByConsole(providers().get(providerID)),
    /** Whether OpenCode Console serves the provider, Go included. */
    fromConsole: (providerID: string) => providers().get(providerID)?.integrationID === "opencode",
    /** A paid model OpenCode Console serves without any limit on it. */
    unlimited: (model: ModelInfo) =>
      Boolean(info()) &&
      servedByConsole(providers().get(model.providerID)) &&
      !model.cost.every((cost) => cost.input === 0) &&
      usage(model) === undefined,
  }
}

/** How a model's limits read where they are short on space: nothing while there's plenty left. */
export function limitLabel(usage: ModelUsage | undefined, model: ModelInfo) {
  if (!usage) return undefined
  const level = usageLevel(usage, model)
  if (level === "plenty") return undefined
  if (level === "reached") return { text: "Limit reached", danger: true }
  return { text: `${formatDollars(usage.left)} left`, danger: level === "out" }
}

// Each warning shows once per model while OpenCode runs, however many sessions use the model.
const warned = new Set<string>()

/** Reloads limits as the session's turns end, and warns once as the selected model runs low and once at its limit. */
export function useUsageAlerts(sessionID: () => string) {
  const data = useData()
  const local = useLocal()
  const toast = useToast()
  const keymap = Keymap.use()
  const limits = useUsageLimits()
  onCleanup(
    data.on("session.execution.succeeded", (event) => {
      if (event.data.sessionID === sessionID() && limits.info()) limits.load(true)
    }),
  )
  createEffect(() => {
    const selected = local.model.current()
    const model = limits
      .models()
      .find((item) => item.providerID === selected?.providerID && item.id === selected?.modelID)
    const usage = model && limits.usage(model)
    if (!model || !usage) return
    const level = usageLevel(usage, model)
    if (level === "plenty") return
    const key = `${model.providerID}/${model.id}:${level === "reached" ? "reached" : "low"}`
    if (warned.has(key)) return
    warned.add(key)
    if (level === "reached") {
      toast.show({
        title: `${model.name} limit reached`,
        message: `Resets ${formatReset(usage.resetsAt)}`,
        variant: "error",
        action: { label: "Switch model", run: () => keymap.dispatch("model.list") },
      })
      return
    }
    toast.show({
      title: `Running low on ${model.name}`,
      message: `${formatDollars(usage.left)} left · resets ${formatReset(usage.resetsAt)}`,
      variant: "warning",
      action: { label: "Switch model", run: () => keymap.dispatch("model.list") },
    })
  })
}

/** Why a turn stopped at a usage limit or for lack of credits, and how to keep going; nothing for other errors. */
export function useLimitNotice(message: () => SessionMessageAssistant) {
  const limits = useUsageLimits()
  const shortcut = Keymap.useShortcut("model.list")
  return createMemo(() => {
    const value = message()
    const error = value.error
    if (!error) return
    const reset = refusalReset(error) ?? retryReset(error, value.time.completed ?? value.time.created)
    const resets = reset === undefined ? "" : `Resets ${formatReset(reset)}. `
    const name =
      limits.models().find((item) => item.providerID === value.model.providerID && item.id === value.model.id)?.name ??
      value.model.id
    const go = goNotice(error, resets, limits.fromConsole(value.model.providerID))
    if (go) return { ...go, key: shortcut() ?? "/models" }
    if (error.type === "provider.go-limit")
      return {
        title: `OpenCode Go ${[goLimitName(error), "usage limit reached"].filter(Boolean).join(" ")}`,
        body: `${resets}Switch to a free model with`,
        key: shortcut() ?? "/models",
        link: { label: "Or turn on Extra Usage on your Go page to keep going now:", href: goLimitLink(error) },
      }
    if (error.type === "provider.model-budget-limit")
      return { title: `${name} usage limit reached`, body: `${resets}Switch model with`, key: shortcut() ?? "/models" }
    if (error.type === "provider.budget-limit")
      return {
        title: "Usage limit reached",
        body: `${resets}Paid models are paused. Switch to a free model with`,
        key: shortcut() ?? "/models",
      }
    if (error.status === 402 && limits.served(value.model.providerID))
      return {
        title: `${limits.info()?.workspace.name ?? "Your workspace"} is out of credits`,
        body: "Paid models are paused until an admin adds credits in OpenCode Console.",
      }
    return undefined
  })
}

/**
 * A Go refusal, usage limit or empty balance says what happened, when Go comes back, and links the steps OpenCode
 * Console offers in its metadata. Without an offered step it is left to the notice or error line shown before, except
 * that a limit or empty balance names who can take the step.
 */
function goNotice(error: NonNullable<SessionMessageAssistant["error"]>, resets: string, fromConsole: boolean) {
  // Console's free limit says the workspace has Go while this client is still on a free model: the fix is to pick a
  // Go model, not a step in Console's metadata.
  if (error.type === "provider.go-active")
    return { title: "Free usage limit reached", body: "Switch to an OpenCode Go model with" }
  // Any provider can answer 402 with a body, so only OpenCode Console's own gets Go's wording.
  const funding = error.status === 402 && fromConsole
  if (!funding && error.type !== "provider.go-limit" && error.type !== "provider.go-access") return
  const refusal = GoRefusal.decode(error.response?.body)
  if (!refusal) return
  const plan = GoRefusal.planName(refusal.product)
  const links = [refusal.action, refusal.secondary].flatMap((action) =>
    action ? [{ label: `${goActionLabel(action.kind, plan)}:`, href: action.url }] : [],
  )
  // Console offers no step to a plain member or a service key, only who can take it, so the notice says the same.
  const admin = (text: string) => (links.length > 0 ? "" : `${text} `)
  if (funding) {
    if (refusal.source === undefined || (links.length === 0 && refusal.workspace === undefined)) return
    const title = refusal.source === "go_balance" ? "OpenCode Go limit used up" : "Your balance is empty"
    const empty = refusal.source === "go_balance" ? "Your balance has run out. " : ""
    return {
      title,
      body: `${empty}${admin("An owner or admin can add balance.")}Switch to a free model with`,
      links,
    }
  }
  if (error.type === "provider.go-limit") {
    const title = `Leptos Code ${plan} ${[goWindowName(refusal.limitName), "limit reached"].filter(Boolean).join(" ")}`
    if (links.length === 0 && refusal.workspace === undefined) return
    return {
      title,
      body: `${resets}${admin("An owner or admin can turn on Use balance.")}Switch to a free model with`,
      links,
    }
  }
  if (links.length === 0) return
  const body = (text: string) => ({ body: `${text} Switch to a free model with`, links })
  if (refusal.reason === "ended")
    return { title: `Leptos Code ${plan} has ended`, ...body("Your sessions and settings are unchanged.") }
  if (refusal.reason === "paused")
    return refusal.resumesAt === undefined
      ? { title: `Leptos Code ${plan} is paused`, ...body("It resumes on its own at the end of the pause.") }
      : {
          title: `Leptos Code ${plan} is paused until ${formatDay(refusal.resumesAt)}`,
          ...body("It resumes on its own then."),
        }
  if (refusal.reason === "lapsed")
    return {
      title: `Leptos Code ${plan} is waiting for its renewal`,
      ...body(
        refusal.action?.kind === "pay"
          ? `${plan} comes back as soon as next month is paid.`
          : `${plan} comes back once the payment method is updated.`,
      ),
    }
  return undefined
}

export function UsageLimitNotice(props: {
  notice: {
    title: string
    body: string
    key?: string
    link?: { label: string; href: string }
    links?: ReadonlyArray<{ label: string; href: string }>
  }
}) {
  const theme = useTheme()
  return (
    <box
      marginLeft={2}
      border={["left"]}
      customBorderChars={SplitBorder.customBorderChars}
      borderColor={theme.border.base}
      paddingLeft={1}
      paddingTop={1}
      paddingBottom={1}
    >
      <text fg={theme.text.base}>{props.notice.title}</text>
      <text fg={theme.text.muted} wrapMode="word">
        {props.notice.body}
        <Show when={props.notice.key}>
          {(key) => (
            <>
              {" "}
              <span style={{ fg: theme.text.base }}>{key()}</span> to continue.
            </>
          )}
        </Show>
      </text>
      <Show when={props.notice.link}>
        {(link) => (
          <box paddingTop={1}>
            <text fg={theme.text.muted} wrapMode="word">
              {link().label}
            </text>
            <Link href={link().href} fg={theme.text.base} />
          </box>
        )}
      </Show>
      <Show when={props.notice.links?.length}>
        <box paddingTop={1}>
          <For each={props.notice.links}>
            {(link, index) => (
              <box paddingTop={index() > 0 ? 1 : 0}>
                <text fg={theme.text.muted} wrapMode="word">
                  {link.label}
                </text>
                <Link href={link.href} fg={theme.text.base} />
              </box>
            )}
          </For>
        </box>
      </Show>
    </box>
  )
}
