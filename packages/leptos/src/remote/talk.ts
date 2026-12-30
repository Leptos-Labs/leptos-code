/** The talk of one session, as the website is told it: first what was said so far, then what happens. */
import type { EventSubscribeOutput, SelectedEvent } from "@opencode/client/effect/api"
import type { SessionInbox } from "@opencode/schema/session-inbox"
import type { SessionMessage } from "@opencode/schema/session-message"
import { stepOf, type Question, type Step } from "./steps.js"

export const TALK_EVENTS = [
  "session.inbox.enqueued",
  "session.inbox.delivered",
  "session.inbox.cancelled",
  "session.text.started",
  "session.text.delta",
  "session.text.ended",
  "session.reasoning.started",
  "session.reasoning.delta",
  "session.reasoning.ended",
  "session.tool.input.started",
  "session.tool.called",
  "session.tool.success",
  "session.tool.failed",
  "session.synthetic",
  "session.skill.activated",
  "session.shell.started",
  "session.shell.ended",
  "session.retry.scheduled",
  "session.compaction.ended",
  "session.compaction.failed",
  "session.execution.started",
  "session.execution.succeeded",
  "session.execution.failed",
  "session.execution.interrupted",
] as const
export type TalkEvent = SelectedEvent<EventSubscribeOutput, (typeof TALK_EVENTS)[number]>

/** What server/remote.js takes: user, text, thought, tool, ask, asked, end, note and reset. */
export type Told = { readonly type: string; readonly [key: string]: unknown }

export interface Ask extends Question {
  readonly requestID: string
  readonly sessionID: string
  /** The tool call it is about, when that is one of this session's own. */
  readonly call?: { readonly messageID: string; readonly id: string }
}
export interface Snapshot {
  readonly messages: readonly SessionMessage.Info[]
  readonly inbox: readonly SessionInbox.Info[]
  /** A message that was taken back: it and what came after it are not part of the talk now. */
  readonly until?: string
  readonly isRunning: boolean
  readonly asks: readonly Ask[]
}
export type Decision = "once" | "always" | "reject"

const ID_MAX = 100
const RESULT = 20_000
const OLD_RESULT = 2000
const OLD_LINES = 200
const PARTIAL = "This is too long to show here in full, so it can only be allowed in the terminal."

const idOf = (...parts: readonly (string | number)[]) => parts.join(".").replace(/[^\w:.-]/g, "_").slice(-ID_MAX)
const textOf = (content: readonly { readonly type: string }[] | undefined) =>
  (content ?? []).flatMap((part) => ("text" in part && typeof part.text === "string" ? [part.text] : [`(${part.type})`])).join("\n")
const cut = (text: string, most: number) => (text.length > most ? `${text.slice(0, most)}\n…` : text)

interface Shown extends Step {
  readonly name: string
  readonly input: unknown
  isOver: boolean
  isRefused?: boolean
}

export class Talk {
  /** Does the website show it as busy? Only an "end" stops that. */
  #isBusy = false
  #isRunning = false
  #held: (() => void)[] | undefined
  #waiting = new Map<string, SessionInbox.Item>()
  #said = new Set<string>()
  #live = new Map<string, { type: "text" | "thought"; text: string }>()
  #told = new Map<string, number>()
  #names = new Map<string, string>()
  #tools = new Map<string, Shown>()
  #asks = new Map<string, Ask & { readonly id: string }>()

  constructor(
    private readonly tell: (event: Told) => void,
    private readonly sessionID: string,
    private readonly folder: string,
  ) {}

  get asks(): readonly Ask[] {
    return [...this.#asks.values()]
  }

  /** From here on events wait for `replay`, which knows which of them it already told. */
  hold() {
    this.#held ??= []
  }

  on(event: TalkEvent) {
    this.#then(() => this.#take(event))
  }

  replay({ messages, inbox, until, isRunning, asks }: Snapshot) {
    const held = this.#held ?? []
    this.#held = undefined
    for (const known of [this.#waiting, this.#said, this.#told, this.#tools, this.#asks]) known.clear()
    this.#isBusy = false
    this.tell({ type: "reset" })
    for (const item of inbox) this.#waiting.set(item.id, item)
    for (const message of messages) {
      if (message.id === until) break
      this.#old(message)
    }
    for (const [id, { type, text }] of this.#live) {
      if (this.#told.has(id)) this.#live.delete(id)
      else if (text) this.#words(type, id, text)
    }
    this.#isRunning = isRunning
    if (!isRunning) this.#end("answered", "replayed")
    for (const ask of asks) this.#put(ask)
    for (const then of held) then()
  }

  note(text: string) {
    this.#then(() => this.tell({ type: "note", text }))
  }

  ask(ask: Ask) {
    this.#then(() => this.#put(ask))
  }

  asked(requestID: string, decision: Decision) {
    this.#then(() => this.#settle(requestID, decision))
  }

  /**
   * An answer from the website, for the question it was shown there → what to reply to which request. A question that
   * wasn't shown in full can only be refused: it is asked again instead.
   */
  answer(id: string, choice: "once" | "always" | "no"): { readonly ask: Ask; readonly decision: Decision } | undefined {
    const ask = [...this.#asks.values()].find((one) => one.id === id)
    if (!ask) return undefined
    if (choice === "no") return { ask, decision: "reject" }
    if (!ask.isWhole) {
      this.note(PARTIAL)
      this.#ask(ask)
      return undefined
    }
    return { ask, decision: choice === "always" && ask.offersAlways ? "always" : "once" }
  }

  #then(then: () => void) {
    if (this.#held) this.#held.push(then)
    else then()
  }
  #put(ask: Ask) {
    if (this.#asks.has(ask.requestID)) return
    const row = ask.call && idOf(ask.call.messageID, ask.call.id)
    const tool = row ? this.#tools.get(row) : undefined
    // One row shows one question. What isn't about a step here, as a helper's question, gets a row of its own.
    const isFree = tool && !tool.isOver && ![...this.#asks.values()].some((one) => one.id === row)
    const shown = { ...ask, id: isFree && row ? row : idOf(ask.requestID) }
    this.#asks.set(ask.requestID, shown)
    this.#ask(shown)
  }
  #settle(requestID: string, decision: Decision) {
    const ask = this.#asks.get(requestID)
    if (!ask) return
    this.#asks.delete(requestID)
    this.tell({ type: "asked", id: ask.id, choice: decision === "reject" ? "no" : decision })
    const tool = this.#tools.get(ask.id)
    if (!tool) this.tell({ type: "tool", id: ask.id, label: ask.label, lines: ask.lines, state: decision === "reject" ? "refused" : "done" })
    else if (decision === "reject") tool.isRefused = true
    else this.tell({ type: "tool", id: ask.id, label: tool.label, lines: tool.lines, state: "running" })
    // (a helper may ask while its session itself is at rest)
    if (!this.#isRunning && !this.#asks.size) this.#end("answered", requestID)
  }

  #ask(ask: Ask & { readonly id: string }) {
    this.#isBusy = true
    this.tell({ type: "ask", id: ask.id, label: ask.label, lines: ask.lines, always: ask.always, ...(!ask.isWhole && { cut: true }) })
  }
  #user(id: string, text: string, files: readonly { readonly name?: string }[] = []) {
    if (this.#said.has(id)) return
    this.#said.add(id)
    this.#isBusy = true
    const names = files.map((file) => `[${file.name ?? "file"}]`).join(" ")
    this.tell({ type: "user", id, text: [text, names].filter(Boolean).join("\n") })
  }
  #words(type: "text" | "thought", id: string, text: string) {
    this.#isBusy = true
    this.#told.set(id, (this.#told.get(id) ?? 0) + text.length)
    this.tell({ type, id, text })
  }
  #ended(type: "text" | "thought", id: string, text: string) {
    this.#live.delete(id)
    const rest = text.slice(this.#told.get(id) ?? 0)
    if (rest) this.#words(type, id, rest)
  }
  #begun(id: string, name: string, input: unknown) {
    if (this.#tools.has(id)) return
    this.#isBusy = true
    const tool: Shown = { name, input, isOver: false, ...stepOf({ name, input }, this.folder) }
    this.#tools.set(id, tool)
    this.tell({ type: "tool", id, label: tool.label, lines: tool.lines, state: "running" })
  }
  #done(id: string, state: "done" | "failed", result: string, metadata?: unknown) {
    const tool = this.#tools.get(id)
    if (!tool || tool.isOver) return
    tool.isOver = true
    const { label, lines } = metadata ? stepOf({ name: tool.name, input: tool.input, metadata }, this.folder) : tool
    this.tell({ type: "tool", id, label, lines, state: tool.isRefused ? "refused" : state, result: cut(result, RESULT) })
  }
  #end(how: "answered" | "stopped" | "failed", id: string, text = "") {
    if (!this.#isBusy) return
    this.#isBusy = false
    for (const [tool, { isOver }] of this.#tools) if (!isOver) this.#done(tool, "failed", "stopped")
    this.#names.clear()
    this.#live.clear()
    this.tell({ type: "end", id, how, ...(text && { text }) })
    // (an "end" takes every question off the website: a helper's still waits)
    for (const [requestID, ask] of this.#asks) {
      if (ask.sessionID === this.sessionID) this.#asks.delete(requestID)
      else this.#ask(ask)
    }
  }

  #old(message: SessionMessage.Info) {
    switch (message.type) {
      case "user":
        return this.#user(message.id, message.text, message.files)
      case "synthetic":
        return message.description ? this.note(message.description) : undefined
      case "skill":
        return this.note(`skill: ${message.name}`)
      case "shell":
        this.#begun(message.shellID, "shell", { command: message.command })
        return message.status === "running" ? undefined : this.#done(message.shellID, message.exit ? "failed" : "done", cut(message.output?.output ?? "", OLD_RESULT))
      case "compaction":
        return message.status === "completed" ? this.note(SUMMED_UP) : undefined
      case "idle":
        return this.#end(HOW[message.outcome], message.id, message.error?.message)
      case "assistant":
        return this.#oldAnswer(message)
    }
  }
  #oldAnswer(message: SessionMessage.Assistant) {
    const count = { text: 0, reasoning: 0 }
    for (const part of message.content) {
      if (part.type !== "tool") {
        const id = idOf(message.id, part.type, count[part.type]++)
        if (part.text) this.#words(part.type === "text" ? "text" : "thought", id, part.text)
        continue
      }
      const id = idOf(message.id, part.id)
      const { state } = part
      this.#names.set(id, part.name)
      if (state.status === "streaming") continue
      if (state.status === "running") {
        this.#begun(id, part.name, state.input)
        continue
      }
      const isDone = state.status === "completed"
      const { label, lines } = stepOf({ name: part.name, input: state.input, metadata: state.metadata }, this.folder)
      this.#tools.set(id, { name: part.name, input: state.input, label, lines, isOver: true })
      this.#isBusy = true
      this.tell({
        type: "tool",
        id,
        label,
        lines: lines.length > OLD_LINES ? [...lines.slice(0, OLD_LINES), { text: "…", kind: "dim" }] : lines,
        state: isDone ? "done" : "failed",
        result: cut(isDone ? textOf(state.content) : state.error.message, OLD_RESULT),
      })
    }
  }

  #take(event: TalkEvent) {
    switch (event.type) {
      case "session.inbox.enqueued":
        return void this.#waiting.set(event.data.inboxID, event.data.item)
      case "session.inbox.cancelled":
        return void this.#waiting.delete(event.data.inboxID)
      case "session.inbox.delivered": {
        const item = this.#waiting.get(event.data.inboxID)
        this.#waiting.delete(event.data.inboxID)
        if (item?.type === "user") this.#user(event.data.inboxID, item.payload.text, item.payload.files)
        if (item?.type === "synthetic" && item.payload.description) this.note(item.payload.description)
        return
      }
      case "session.text.started":
        return this.#starts("text", idOf(event.data.assistantMessageID, "text", event.data.ordinal))
      case "session.text.delta":
        return this.#grows(idOf(event.data.assistantMessageID, "text", event.data.ordinal), event.data.delta)
      case "session.text.ended":
        return this.#ended("text", idOf(event.data.assistantMessageID, "text", event.data.ordinal), event.data.text)
      case "session.reasoning.started":
        return this.#starts("thought", idOf(event.data.assistantMessageID, "reasoning", event.data.ordinal))
      case "session.reasoning.delta":
        return this.#grows(idOf(event.data.assistantMessageID, "reasoning", event.data.ordinal), event.data.delta)
      case "session.reasoning.ended":
        return this.#ended("thought", idOf(event.data.assistantMessageID, "reasoning", event.data.ordinal), event.data.text)
      case "session.tool.input.started":
        return void this.#names.set(idOf(event.data.assistantMessageID, event.data.id), event.data.name)
      case "session.tool.called": {
        const id = idOf(event.data.assistantMessageID, event.data.id)
        return this.#begun(id, this.#names.get(id) ?? "tool", event.data.input)
      }
      case "session.tool.success":
        return this.#done(idOf(event.data.assistantMessageID, event.data.id), "done", textOf(event.data.content), event.data.metadata)
      case "session.tool.failed":
        return this.#done(idOf(event.data.assistantMessageID, event.data.id), "failed", event.data.error.message)
      case "session.synthetic":
        return event.data.description ? this.note(event.data.description) : undefined
      case "session.skill.activated":
        return this.note(`skill: ${event.data.name}`)
      case "session.shell.started":
        return this.#begun(event.data.shell.id, "shell", { command: event.data.shell.command })
      case "session.shell.ended":
        this.#done(event.data.shell.id, event.data.shell.exit ? "failed" : "done", event.data.output.output)
        // (one the user started, with no answer going on)
        return this.#isRunning ? undefined : this.#end("answered", event.id)
      case "session.retry.scheduled":
        return event.data.attempt === 1 ? this.note(`trying again: ${event.data.error.message}`) : undefined
      case "session.compaction.ended":
        return this.note(SUMMED_UP)
      case "session.compaction.failed":
        return this.note(`couldn't sum up the talk: ${event.data.error.message}`)
      case "session.execution.started":
        this.#isRunning = true
        return
      case "session.execution.succeeded":
        this.#isRunning = false
        return this.#end("answered", event.id)
      case "session.execution.interrupted":
        this.#isRunning = false
        return this.#end("stopped", event.id)
      case "session.execution.failed":
        this.#isRunning = false
        return this.#end("failed", event.id, event.data.error.message)
    }
  }
  #starts(type: "text" | "thought", id: string) {
    if (!this.#told.has(id)) this.#live.set(id, { type, text: "" })
  }
  #grows(id: string, more: string) {
    const live = this.#live.get(id)
    // (from the middle on it can't be placed: the end of it brings all of it)
    if (!live) return
    live.text += more
    this.#words(live.type, id, more)
  }
}

const SUMMED_UP = "The talk so far was summed up, to make room."
const HOW = { succeeded: "answered", failed: "failed", interrupted: "stopped" } as const
