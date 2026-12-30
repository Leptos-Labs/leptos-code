/** What the website calls a session's mode. */
export type Mode = "build" | "auto" | "plan"

export const PLAN = "plan"
export const BUILD = "build"

/**
 * The one place that says which mode a session is in. For auto mode: say "auto" here, list a command "auto" in
 * plugin.ts (the website shows its switch then) and let it only ever stop.
 */
export const modeOf = (session: { readonly agent?: string }): Mode => (session.agent === PLAN ? "plan" : "build")

/**
 * The agent for a mode command of the website, or nothing when there is nothing to change. The website can stop auto
 * mode and never start it, whatever it sends: that is why "auto" gives nothing here.
 */
export function modeFor(id: string, text: string, now: Mode): typeof PLAN | typeof BUILD | undefined {
  if (id !== "plan") return undefined
  const on = text === "on" ? true : text === "off" ? false : now !== "plan"
  if (on) return now === "plan" ? undefined : PLAN
  return now === "plan" ? BUILD : undefined
}
