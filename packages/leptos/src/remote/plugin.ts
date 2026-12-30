/**
 * /rc: a session on the website of the Leptos server, to follow and steer from there. The connection lives here, in the
 * background service: one per session, with or without a screen open.
 */
import { createHash } from "node:crypto"
import { hostname } from "node:os"
import { define } from "@opencode/plugin/effect/plugin"
import type { EventSubscribeOutput, SelectedEvent } from "@opencode/client/effect/api"
import { Agent } from "@opencode/schema/agent"
import type { Form } from "@opencode/schema/form"
import type { Location } from "@opencode/schema/location"
import { Model } from "@opencode/schema/model"
import type { Permission } from "@opencode/schema/permission"
import { Session } from "@opencode/schema/session"
import type { SessionInbox } from "@opencode/schema/session-inbox"
import { SessionMessage } from "@opencode/schema/session-message"
import { Effect, Exit, Option, Queue, Schedule, Scope, Stream } from "effect"
import { SignIn } from "../signin.js"
import { Mode } from "../mode.js"
import { modeFor, modeOf } from "./mode.js"
import { openRemote, type About, type Command, type Link, type Pace } from "./open.js"
import { Remote, type Shared } from "./rpc.js"
import { questionOf, tilde, type Call } from "./steps.js"
import { TALK_EVENTS, Talk, type Ask } from "./talk.js"

/** What the plugin needs of a session that plugins can't reach by themselves. */
export interface Core {
  /** Keeps this folder's services (and with them this plugin) loaded for as long as the scope is open. */
  readonly keep: Effect.Effect<void, never, Scope.Scope>
  /** The newest messages, oldest first. */
  readonly messages: (sessionID: Session.ID, most: number) => Effect.Effect<readonly SessionMessage.Info[], unknown>
  readonly message: (sessionID: Session.ID, messageID: SessionMessage.ID) => Effect.Effect<SessionMessage.Info | undefined, unknown>
  readonly inbox: (sessionID: Session.ID) => Effect.Effect<readonly SessionInbox.Info[], unknown>
  readonly isRunning: (sessionID: Session.ID) => Effect.Effect<boolean>
  readonly takeBack: (sessionID: Session.ID, messageID: SessionMessage.ID) => Effect.Effect<unknown, unknown>
  readonly putBack: (sessionID: Session.ID) => Effect.Effect<unknown, unknown>
  readonly fork: (sessionID: Session.ID) => Effect.Effect<Session.Info, unknown>
}

const EVENTS = [
  ...TALK_EVENTS,
  "session.renamed",
  "session.agent.selected",
  "session.model.selected",
  "session.moved",
  "session.archived",
  "session.deleted",
  "session.revert.staged",
  "session.revert.cleared",
  "session.revert.committed",
  "permission.asked",
  "permission.replied",
  "form.created",
  "form.replied",
  "form.cancelled",
  "command.updated",
] as const
type Happened = SelectedEvent<EventSubscribeOutput, (typeof EVENTS)[number]>
const isOfTalk = (event: Happened): event is Extract<Happened, { type: (typeof TALK_EVENTS)[number] }> => (TALK_EVENTS as readonly string[]).includes(event.type)

const OVER: ReadonlySet<string> = new Set(["session.execution.succeeded", "session.execution.failed", "session.execution.interrupted"])

// What the terminal calls a model's own reasoning level: the website says nothing then.
const DEFAULT = "default"
const KEY = "session:"
const MESSAGES = 400
const NAME = 60
const LEAST_SHARED_MS = 10_000
const LOOK_MS = 2000
const OFF: Shared = { state: "off", url: "", why: "" }
const CONNECTING: Shared = { ...OFF, state: "connecting" }
const INSTEAD = "The user didn't answer this and wrote a message instead: it comes next."
const ANSWERED = "The user answers this with a message: it comes next."

// The website's words for these are its own; the texts are for an older one.
const OWN: readonly { readonly id: string; readonly about: string; readonly takesText: boolean }[] = [
  { id: "plan", about: "only look and make a plan, or stop that", takesText: false },
  { id: "auto", about: "stop auto mode: only the terminal starts it", takesText: false },
  { id: "compact", about: "sum the talk up, to make room", takesText: false },
  { id: "undo", about: "take back your last message and what it did to files", takesText: false },
  { id: "redo", about: "undo that", takesText: false },
  { id: "status", about: "model, folder and mode", takesText: false },
  { id: "rename", about: "name this session", takesText: true },
  { id: "fork", about: "go on in a copy of this session", takesText: false },
  { id: "remote", about: "stop showing this session on the website", takesText: false },
]
const KNOWN = new Set(["init", "review", "ultracode"])
// Never from the website, whoever adds a command by that name: it can't turn auto mode on or touch the sign-in.
const NEVER = new Set(["auto", "login", "logout", "rc", "remote-control"])

export function websiteCommands(commands: readonly { readonly name: string; readonly description?: string }[]): About["commands"] {
  const theirs = commands.filter(({ name }) => !NEVER.has(name.toLowerCase()) && !OWN.some((one) => one.id === name))
  return [...OWN, ...theirs.map(({ name, description = "" }) => ({ id: name, about: description, takesText: true, ...(!KNOWN.has(name) && { custom: true }) }))]
}

export const nameOf = (text: string) =>
  Array.from(text.replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, "").replace(/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]+/g, " ").replace(/\s+/g, " ").trim()).slice(0, NAME).join("").trim()
// (a session without a name has the time it was made for one)
const titleOf = ({ title = "" }: { readonly title?: string }) => (/^(?:New|Child) session - \d{4}-/.test(title) ? "" : title)
const printOf = ({ url, key }: SignIn.Account) => createHash("sha256").update(`${url}\n${key}`).digest("hex").slice(0, 32)
const wordsOf = (error: unknown) => (error instanceof Error && error.message ? error.message : String(error))
const accountNow = () => {
  try {
    return SignIn.account()
  } catch {
    return undefined
  }
}

interface Share {
  readonly sessionID: Session.ID
  /** The plugin that carries it: every folder has one, and may have more. */
  readonly host: object
  readonly scope: Scope.Closeable
  readonly print: string
  readonly talk: Talk
  readonly link: Link
  readonly commands: Queue.Queue<Command>
  about: About
  shown: Shared
  since: number
}

// Of this whole process, so that a session never gets two connections.
const shares = new Map<string, Share>()
const opening = new Set<string>()

export const remotePlugin = <R>(core: Effect.Effect<Core, never, R>, pace: Pace = {}) =>
  define<R | Scope.Scope>({
    id: "leptos.remote",
    effect: Effect.fn(function* (ctx) {
      const engine = yield* core
      const scope = yield* Effect.scope
      const run = Effect.runForkWith(yield* Effect.context<never>())
      const host = {}
      const waiting = new Map<string, Permission.Request>()
      const forms = new Map<string, Form.Info>()
      const isHere = (place: Location.Ref) => place.directory === ctx.location.directory && place.workspaceID === ctx.location.workspaceID
      const mine = (sessionID: string) => {
        const share = shares.get(sessionID)
        return share?.host === host ? share : undefined
      }
      // The share a session belongs to: its own, or that of the session it is a helper of.
      const shareOf = Effect.fn("LeptosRemote.shareOf")(function* (sessionID: string) {
        for (let id: string | undefined = sessionID; id && shares.size; ) {
          const share = mine(id)
          if (share) return share
          const session: Option.Option<Session.Info> = yield* ctx.session.get({ sessionID: Session.ID.make(id) }).pipe(Effect.option)
          id = Option.getOrUndefined(session)?.parentID
        }
        return undefined
      })
      const logged = (what: string) => <A, E>(effect: Effect.Effect<A, E>) =>
        effect.pipe(Effect.asVoid, Effect.catchCause((cause) => Effect.logWarning(`website: ${what} failed`, { cause })))

      const rpc = yield* ctx.rpc
        .register(Remote, {
          get: ({ sessionID }) => Effect.sync(() => shares.get(sessionID)?.shown ?? OFF),
          start: ({ sessionID, name }) => start(Session.ID.make(sessionID), name).pipe(Effect.catch((error) => Effect.succeed({ ...OFF, why: wordsOf(error) }))),
          stop: ({ sessionID }) =>
            Effect.gen(function* () {
              const share = shares.get(sessionID)
              if (share) yield* stop(share).pipe(logged("stopping"))
              return OFF
            }),
        })
        .pipe(Effect.orDie)

      const show = (sessionID: string, shown: Shared) => rpc.events.emit("changed", { sessionID, ...shown }).pipe(logged("telling the screen"))

      /* ── what the website shows beside the talk ── */
      const modelOf = Effect.fn("LeptosRemote.modelOf")(function* (session: Session.Info) {
        if (session.model) return session.model
        const { data } = yield* ctx.model.default()
        return data && Model.Ref.make({ id: data.id, providerID: data.providerID })
      })
      const aboutOf = Effect.fn("LeptosRemote.aboutOf")(function* (session: Session.Info) {
        const model = yield* modelOf(session)
        const mode = modeOf(session)
        return {
          name: hostname(),
          folder: tilde(session.location.directory),
          title: titleOf(session),
          model: model?.id ?? "",
          effort: model?.variant && model.variant !== DEFAULT ? model.variant : "",
          mode,
          plan: mode === "plan",
          commands: websiteCommands((yield* ctx.command.list()).data),
        } satisfies About
      })
      const refresh = Effect.fn("LeptosRemote.refresh")(function* (share: Share) {
        const about = yield* aboutOf(yield* ctx.session.get({ sessionID: share.sessionID }))
        const news = Object.entries(about).filter(([name, value]) => JSON.stringify(value) !== JSON.stringify(share.about[name as keyof About]))
        share.about = about
        if (news.length) share.link.info(Object.fromEntries(news))
      })

      /* ── what it is asked, and its questions ── */
      const askOf = Effect.fn("LeptosRemote.askOf")(function* (share: Share, request: Permission.Request) {
        const { source, sessionID } = request
        const message = source ? yield* engine.message(sessionID, SessionMessage.ID.make(source.messageID)).pipe(Effect.orElseSucceed(() => undefined)) : undefined
        const part = message?.type === "assistant" ? message.content.find((one) => one.type === "tool" && one.id === source?.id) : undefined
        const call: Call | undefined =
          part?.type === "tool" && part.state.status !== "streaming" ? { name: part.name, input: part.state.input, metadata: part.state.metadata } : undefined
        const isOwn = sessionID === share.sessionID
        const helper = isOwn ? undefined : yield* ctx.session.get({ sessionID })
        return {
          ...questionOf(request, call, ctx.location.directory, helper && (titleOf(helper) || "without a name")),
          requestID: request.id,
          sessionID,
          ...(isOwn && source && { call: { messageID: source.messageID, id: source.id } }),
        } satisfies Ask
      })
      const askedIn = (form: Form.Info) =>
        [
          "It asks you something. Answer with a message here, or in the terminal.",
          ...form.fields.flatMap((field) => [
            [field.title, field.description].filter(Boolean).join(": "),
            ...("options" in field && field.options ? field.options.map((option) => `  - ${option.label}${option.description ? `: ${option.description}` : ""}`) : []),
          ]),
        ].join("\n")

      const sync = Effect.fn("LeptosRemote.sync")(function* (share: Share) {
        const { sessionID, talk } = share
        talk.hold()
        const session = yield* ctx.session.get({ sessionID })
        const asks: Ask[] = []
        for (const request of [...waiting.values()]) if ((yield* shareOf(request.sessionID)) === share) asks.push(yield* askOf(share, request))
        const messages = yield* engine.messages(sessionID, MESSAGES)
        const inbox = yield* engine.inbox(sessionID)
        talk.replay({ messages, inbox, until: session.revert?.messageID, isRunning: yield* engine.isRunning(sessionID), asks })
        for (const form of forms.values()) if (form.sessionID === sessionID) talk.note(askedIn(form))
      })

      /* ── what the website asks for ── */
      const reply = (ask: Ask, decision: Permission.Reply, message?: string) =>
        ctx.permission.reply({ sessionID: Session.ID.make(ask.sessionID), requestID: ask.requestID as Permission.ID, decision, message })

      const say = Effect.fn("LeptosRemote.say")(function* ({ sessionID, talk }: Share, text: string, from = "") {
        const { asks } = talk
        yield* ctx.session.prompt({ sessionID, text, delivery: "steer", metadata: { leptos: { from: "website", ...(from && { by: from }) } } })
        // (words are no yes: what still waits for one is refused, and the model reads the words)
        for (const ask of asks) yield* reply(ask, "reject", INSTEAD).pipe(Effect.ignore)
        for (const form of [...forms.values()]) if (form.sessionID === sessionID) yield* ctx.session.form.cancel({ sessionID, formID: form.id, message: ANSWERED }).pipe(Effect.ignore)
      })

      const set = Effect.fn("LeptosRemote.set")(function* ({ sessionID, talk }: Share, wanted: { readonly model?: string; readonly effort?: string }) {
        const now = yield* modelOf(yield* ctx.session.get({ sessionID }))
        const { data: models } = yield* ctx.model.list()
        const id = wanted.model ?? now?.id
        const model = models.find((one) => one.id === id && (wanted.model !== undefined || one.providerID === now?.providerID))
        if (!model) return talk.note(id ? `There is no model ${id} in the terminal.` : "Pick a model first.")
        const effort = wanted.effort ?? now?.variant ?? ""
        const variant = model.variants?.find((one) => one.id === effort)?.id
        if (wanted.effort && !variant) return talk.note(`${model.name} has no reasoning level "${wanted.effort}".`)
        yield* ctx.session.switchModel({ sessionID, model: Model.Ref.make({ id: model.id, providerID: model.providerID, ...(variant && { variant }) }) })
      })

      const undo = Effect.fn("LeptosRemote.undo")(function* ({ sessionID, talk }: Share) {
        const { revert } = yield* ctx.session.get({ sessionID })
        const messages = yield* engine.messages(sessionID, MESSAGES)
        const end = revert ? messages.findIndex((one) => one.id === revert.messageID) : messages.length
        const last = messages.slice(0, Math.max(0, end)).findLast((one) => one.type === "user" && one.text.trim() !== "")
        if (!last) return talk.note("There is nothing to take back.")
        yield* ctx.session.interrupt({ sessionID })
        yield* ctx.session.wait({ sessionID })
        yield* engine.takeBack(sessionID, last.id)
      })

      const carryOut = Effect.fn("LeptosRemote.do")(function* (share: Share, id: string, text: string) {
        const { sessionID, talk } = share
        const session = yield* ctx.session.get({ sessionID })
        const known = websiteCommands((yield* ctx.command.list()).data).find((one) => one.id === id)
        if (!known) return
        if (known.custom || KNOWN.has(id)) return yield* ctx.session.command({ sessionID, name: id, text, delivery: "steer" })
        if (id === "plan") {
          const agent = modeFor(id, text, modeOf(session))
          if (agent) yield* ctx.session.switchAgent({ sessionID, agent: Agent.ID.make(agent) })
        }
        // (whatever it sends along)
        if (id === "auto") Mode.turnOff(sessionID)
        if (id === "compact") yield* ctx.session.compact({ sessionID })
        if (id === "undo") yield* undo(share)
        if (id === "redo") {
          if (session.revert) yield* engine.putBack(sessionID)
          else talk.note("There is nothing to put back.")
        }
        if (id === "status") {
          const { model, effort, folder, mode } = share.about
          talk.note([`model   ${[model || "none", effort && `effort ${effort}`].filter(Boolean).join(" · ")}`, `folder  ${folder}`, `mode    ${mode}`].join("\n"))
        }
        if (id === "rename") {
          if (nameOf(text)) yield* ctx.session.update({ sessionID, title: nameOf(text) })
          else talk.note("/rename <name>")
        }
        if (id === "fork") yield* open((yield* engine.fork(sessionID)).id, "")
        // (it would end the very fiber that does it)
        if (id === "remote") run(stop(share))
      })

      // One like this one. Auto mode belongs to one session, so it isn't brought along: only the terminal turns it on.
      const another = Effect.fn("LeptosRemote.another")(function* ({ sessionID }: Share) {
        const { location, model, agent } = yield* ctx.session.get({ sessionID })
        const next = yield* ctx.session.create({ location, model, agent })
        yield* open(next.id, "")
      })

      const follow = (share: Share, command: Command) => {
        if (command.type === "sync") return sync(share)
        if (command.type === "say") return say(share, command.text, command.from)
        if (command.type === "set") return set(share, command)
        if (command.type === "do") return carryOut(share, command.id, command.text)
        return command.type === "new" ? another(share) : Effect.void
      }

      /* ── on and off ── */
      const end = Effect.fn("LeptosRemote.end")(function* (share: Share) {
        if (shares.get(share.sessionID) !== share) return false
        shares.delete(share.sessionID)
        yield* Scope.close(share.scope, Exit.void)
        return true
      }, Effect.uninterruptible)
      const stop: (share: Share, why?: string) => Effect.Effect<void, unknown> = Effect.fn("LeptosRemote.stop")(function* (share: Share, why = "") {
        if (!(yield* end(share))) return
        yield* ctx.storage.remove(KEY + share.sessionID)
        yield* show(share.sessionID, { ...OFF, why })
      }, Effect.uninterruptible)

      const open: (sessionID: Session.ID, instead: string) => Effect.Effect<Shared, unknown> = Effect.fn("LeptosRemote.open")(function* (sessionID: Session.ID, instead: string) {
        const account = accountNow()
        if (!account) return { ...OFF, why: "this needs a Leptos: /login signs you in to one" }
        if (shares.has(sessionID) || opening.has(sessionID)) return shares.get(sessionID)?.shown ?? CONNECTING
        opening.add(sessionID)
        return yield* connect(sessionID, instead, account).pipe(Effect.ensuring(Effect.sync(() => opening.delete(sessionID))))
      })

      const connect = Effect.fn("LeptosRemote.connect")(function* (sessionID: Session.ID, instead: string, account: SignIn.Account) {
        const session = yield* ctx.session.get({ sessionID })
        const about = yield* aboutOf(session)
        const own = yield* Scope.fork(scope)
        yield* engine.keep.pipe(Scope.provide(own))
        const commands = yield* Queue.unbounded<Command>()
        const talk: Talk = new Talk((event) => share.link.send(event), sessionID, session.location.directory)
        talk.hold()
        const link = openRemote({
          base: account.url,
          key: account.key,
          info: about,
          instead,
          pace,
          onCommand(command) {
            // (what waited its turn is then up, as with Esc in the terminal)
            if (command.type === "stop") return void run(ctx.session.interrupt({ sessionID, resume: true }).pipe(logged("stopping")))
            if (command.type === "answer") {
              // (now, while it is certain which question this answers)
              const answer = talk.answer(command.ask, command.choice)
              return void (answer && run(reply(answer.ask, answer.decision).pipe(logged("answering"))))
            }
            if (command.type === "sync") talk.hold()
            Queue.offerUnsafe(commands, command)
          },
          onState(state, why, code) {
            if (shares.get(sessionID) !== share || code === "closed") return
            if (state === "off") {
              // The server forgets its sessions when it restarts, and one that was away for long: shared again, as new.
              if (code !== "gone" || !share.since || Date.now() - share.since < LEAST_SHARED_MS) return void run(stop(share, why))
              return void run(end(share).pipe(Effect.andThen(open(sessionID, "")), logged("sharing again")))
            }
            share.shown = { state: state === "on" ? "on" : "connecting", url: link.url, why }
            if (state === "on") share.since ||= Date.now()
            run(ctx.storage.set(KEY + sessionID, { id: link.id, print: share.print }).pipe(Effect.andThen(show(sessionID, share.shown))))
          },
        })
        const share: Share = { sessionID, host, scope: own, print: printOf(account), talk, link, commands, about, shown: CONNECTING, since: 0 }
        shares.set(sessionID, share)
        yield* Scope.addFinalizer(
          own,
          Effect.promise(() => link.close()).pipe(Effect.andThen(Effect.sync(() => shares.get(sessionID) === share && shares.delete(sessionID)))),
        )
        yield* ctx.storage.set(KEY + sessionID, { id: instead, print: share.print })
        yield* Queue.take(commands).pipe(
          Effect.flatMap((command) => follow(share, command).pipe(Effect.catch((error) => Effect.sync(() => talk.note(`That didn't work: ${wordsOf(error)}`))), logged(command.type))),
          Effect.forever,
          Effect.forkIn(own),
        )
        yield* show(sessionID, share.shown)
        return share.shown
      }, Effect.uninterruptible)

      const start = Effect.fn("LeptosRemote.start")(function* (sessionID: Session.ID, name: string) {
        if (nameOf(name)) yield* ctx.session.update({ sessionID, title: nameOf(name) })
        return yield* open(sessionID, "")
      })

      // What was shared when the service stopped. Of another folder: that one's own plugin does it, once it is loaded.
      const resume = Effect.fn("LeptosRemote.resume")(function* () {
        const { entries } = yield* ctx.storage.scan({ prefix: KEY, limit: 100 })
        const account = accountNow()
        for (const { key, value } of entries) {
          const sessionID = Session.ID.make(key.slice(KEY.length))
          if (shares.has(sessionID)) continue
          const { id = "", print = "" } = value as { id?: string; print?: string }
          const session = Option.getOrUndefined(yield* ctx.session.get({ sessionID }).pipe(Effect.option))
          if (!session || session.time.archived || !account || printOf(account) !== print) {
            yield* ctx.storage.remove(key)
            continue
          }
          if (!isHere(session.location)) {
            yield* load(session.location)
            continue
          }
          yield* open(sessionID, id).pipe(logged("sharing again"))
        }
      })
      // (the plugin of that folder does the rest when it starts, or has started already)
      const load = (place: Location.Ref) =>
        ctx.agent.list({ location: { directory: place.directory } }).pipe(logged("loading a folder"), Effect.forkIn(scope), Effect.asVoid)

      const forget = Effect.fn("LeptosRemote.forget")(function* (sessionID: string) {
        const gone = [...waiting.values()].filter((request) => request.sessionID === sessionID)
        if (!gone.length) return
        const share = yield* shareOf(sessionID)
        for (const { id } of gone) {
          waiting.delete(id)
          share?.talk.asked(id, "reject")
        }
      })
      const heard = Effect.fn("LeptosRemote.heard")(function* (event: Happened) {
        if (event.type === "permission.asked") {
          waiting.set(event.data.id, event.data)
          const share = yield* shareOf(event.data.sessionID)
          return share?.talk.ask(yield* askOf(share, event.data))
        }
        if (event.type === "permission.replied") {
          waiting.delete(event.data.requestID)
          const share = yield* shareOf(event.data.sessionID)
          return share?.talk.asked(event.data.requestID, event.data.reply)
        }
        if (event.type === "form.created") {
          forms.set(event.data.form.id, event.data.form)
          return mine(event.data.form.sessionID)?.talk.note(askedIn(event.data.form))
        }
        if (event.type === "form.replied" || event.type === "form.cancelled") return void forms.delete(event.data.id)
        if (event.type === "command.updated") {
          for (const share of shares.values()) if (share.host === host) yield* refresh(share)
          return
        }
        if (event.type === "session.moved" && isHere(event.data.location)) {
          const before = shares.get(event.data.sessionID)
          if (before && before.host !== host) yield* end(before)
          return yield* resume()
        }
        // (an answer that is stopped takes its questions with it, and no event says so)
        if (OVER.has(event.type)) yield* forget(event.data.sessionID)
        const share = mine(event.data.sessionID)
        if (!share) return
        if (isOfTalk(event)) return share.talk.on(event)
        if (event.type === "session.deleted" || event.type === "session.archived") return yield* stop(share)
        if (event.type === "session.moved") {
          yield* end(share)
          return yield* load(event.data.location)
        }
        if (event.type.startsWith("session.revert.")) {
          share.talk.hold()
          return void Queue.offerUnsafe(share.commands, { type: "sync" })
        }
        yield* refresh(share)
      })

      yield* ctx.event.subscribe({ types: EVENTS }).pipe(
        Stream.runForEach((event) => heard(event).pipe(logged(event.type))),
        Effect.forkScoped({ startImmediately: true }),
      )
      yield* Effect.acquireRelease(
        Effect.sync(() =>
          Mode.watch((sessionID) => {
            const share = mine(sessionID)
            if (share) run(refresh(share).pipe(logged("auto mode")))
          }),
        ),
        (unwatch) => Effect.sync(unwatch),
      )
      yield* resume().pipe(logged("sharing again"), Effect.forkScoped({ startImmediately: true }))
      yield* Effect.suspend(() => {
        const theirs = [...shares.values()].filter((share) => share.host === host)
        if (!theirs.length) return Effect.void
        const account = accountNow()
        const print = account && printOf(account)
        return Effect.forEach(theirs.filter((share) => share.print !== print), (share) => stop(share, account ? "signed in as someone else: /rc shares it there" : "signed out"), { discard: true })
      }).pipe(Effect.repeat(Schedule.spaced(LOOK_MS)), Effect.forkScoped)
    }),
  })
