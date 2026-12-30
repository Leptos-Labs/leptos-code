import { openRemote as open } from "./link.js"
import type { Told } from "./talk.js"

export type Command =
  | { readonly type: "sync" | "stop" | "new" }
  | { readonly type: "say"; readonly text: string; readonly from?: string }
  | { readonly type: "answer"; readonly ask: string; readonly choice: "once" | "always" | "no" }
  | { readonly type: "set"; readonly model?: string; readonly effort?: string }
  | { readonly type: "do"; readonly id: string; readonly text: string }

/** What the website shows about a session beside its talk. */
export interface About {
  readonly name: string
  readonly folder: string
  readonly title: string
  readonly model: string
  readonly effort: string
  readonly plan: boolean
  readonly mode: string
  readonly commands: readonly { readonly id: string; readonly about: string; readonly takesText: boolean; readonly custom?: boolean }[]
}

export type Pace = Partial<Record<"batch" | "beat" | "silence" | "first" | "most" | "call" | "goodbye", number>>

export interface Link {
  readonly id: string
  readonly url: string
  readonly send: (event: Told) => void
  readonly info: (changes: Partial<About>) => void
  readonly close: () => Promise<void>
}

export const openRemote = open as unknown as (options: {
  readonly base: string
  readonly key: string
  readonly info: About
  readonly instead: string
  readonly pace?: Pace
  readonly onCommand: (command: Command) => void
  readonly onState: (state: "on" | "retrying" | "off", why: string, code: string) => void
}) => Link
