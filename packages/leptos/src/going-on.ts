export * as GoingOn from "./going-on.js"

const CLOCK_MS = 60_000
export const TOO_OLD_MS = 7 * 24 * 3600_000
// (a time that isn't known says nothing)
export const isTooOld = (at: number | undefined, now: number) => Boolean(at) && now - (at ?? now) > TOO_OLD_MS

/** For the model, after the service or the computer stopped while it was at work. */
export const GOES_ON =
  "[Leptos, not from the user] Leptos Code was closed while you were at work, and is open again now. Programs that you had started may have stopped, and files may have changed. What was cut off may have happened in full, in part or not at all: look how things are before you do it again."

/** What a terminal has open that is at work. */
export interface Terminal {
  readonly pid: number
  readonly at: number
  readonly folder: string
  /** the sessions that are at work, the one that is shown first */
  readonly busy: readonly string[]
}

const isTerminal = (value: unknown): value is Terminal => {
  const one = value as Partial<Terminal> | null
  return Number.isSafeInteger(one?.pid) && Number.isFinite(one?.at) && typeof one?.folder === "string" && Array.isArray(one.busy)
}

export interface Now {
  readonly now: number
  /** when the computer started */
  readonly booted: number
  readonly isAlive: (pid: number) => boolean
}

/** Those that ended, with what they left behind. (before the computer started again, a number stood for another program) */
export function ended(terminals: Readonly<Record<string, unknown>>, { booted, isAlive }: Now) {
  return Object.entries(terminals).flatMap(([key, one]): { key: string; one?: Terminal }[] => {
    if (!isTerminal(one)) return [{ key }]
    return one.at < booted - CLOCK_MS || !isAlive(one.pid) ? [{ key, one }] : []
  })
}

/** The session that was at work in this folder when its terminal ended, the last one first. */
export function leftIn(folder: string, terminals: Readonly<Record<string, unknown>>, about: Now) {
  const left = ended(terminals, about).flatMap(({ one }) => (one ? [one] : []))
  return left
    .filter((one) => one.folder === folder && !isTooOld(one.at, about.now))
    .toSorted((a, b) => b.at - a.at)
    .flatMap(({ busy }) => busy.filter((id) => typeof id === "string"))
}
