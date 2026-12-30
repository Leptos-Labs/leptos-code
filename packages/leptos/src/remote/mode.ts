import { Mode as Auto } from "../mode.js"

/** What the website calls a session's mode. */
export type Mode = "build" | "auto" | "plan"

export const PLAN = "plan"
export const BUILD = "build"

/** The one place that says which mode a session is in. */
export const modeOf = (session: { readonly id?: string; readonly agent?: string }): Mode =>
  session.agent === PLAN ? "plan" : session.id && Auto.isAuto(session.id) ? "auto" : "build"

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
