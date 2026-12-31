export * as Auto from "./auto.js"

import type { Context } from "@opencode/plugin/effect/plugin"
import type { PermissionEvaluation } from "@opencode/plugin/effect/permission"
import type { Session } from "@opencode/schema/session"
import { Tool } from "@opencode/schema/tool"
import { Cause, Effect, Option, Schema, Stream } from "effect"
import { createAuto } from "./auto/auto.js"
import { staysOld } from "./auto/auto-places.js"
import { isPrinted, locate } from "./auto/code-paths.js"
import { Decide } from "./auto/decide.js"
import { Root } from "./auto/root.js"
import { bringRg } from "./auto/kit.js"
import { Mode } from "./mode.js"
import { Secrets } from "./secrets.js"
import { Ultra } from "./ultra.js"

export { bringRg }

const CHECK_MODEL = "check-model"
const MOST_KEPT = 300

export interface Options {
  /** What the user typed in a session, the oldest first. Not what a tool, a helper or another session wrote. */
  readonly said: (sessionID: Session.ID) => Effect.Effect<readonly string[]>
  /** How long the check may take. */
  readonly ms?: number
}

interface Checker {
  readonly judge: (call: object, signal?: AbortSignal) => Promise<{ readonly go: boolean; readonly why?: string }>
}
type Line = readonly [Session.Info, ...Session.Info[]]

const keep = <K, V>(map: Map<K, V>, key: K, value: V) => {
  if (map.size >= MOST_KEPT) map.delete(map.keys().next().value!)
  map.set(key, value)
}
const keyOf = (request: { sessionID: string; source?: { id: string }; action: string; resources: readonly string[] }) =>
  JSON.stringify([request.sessionID, request.source?.id, request.action, request.resources])

/** Decides what needs no question: the rules in auto/decide.ts, and in auto mode a model for what they leave open. */
export const plugin = Effect.fn("Leptos.auto")(function* (ctx: Context, { said, ms }: Options) {
  const root = ctx.location.directory
  const tools = new Map<string, string>()
  const asking = new Map<string, Decide.Asked>()
  const checkers = new Map<string, Checker>()
  const runPromise = Effect.runPromiseWith(yield* Effect.context<never>())

  // From a session up to the one the user talks to.
  const lineOf = Effect.fnUntraced(function* (sessionID: Session.ID) {
    const line: [Session.Info, ...Session.Info[]] = [yield* ctx.session.get({ sessionID })]
    while (line[0].parentID && line.length < 50) line.unshift(yield* ctx.session.get({ sessionID: line[0].parentID }))
    return line as Line
  })

  const checkModel = ctx.storage
    .get(CHECK_MODEL)
    .pipe(Effect.map((value) => Option.getOrUndefined(Schema.decodeUnknownOption(Mode.CheckModel)(value))))

  const askModel = (top: Session.Info) => (messages: ReadonlyArray<{ content: string }>, signal: AbortSignal) =>
    runPromise(
      Effect.gen(function* () {
        const model = ((yield* checkModel) ??
          (yield* ctx.session.get({ sessionID: top.id })).model) as Session.Info["model"]
        const prompt = messages.map(({ content }) => content).join("\n\n")
        const generate = (variant?: string) =>
          ctx.experimental.generate.text({
            prompt,
            ...(model && { model: { id: model.id, providerID: model.providerID, ...(variant && { variant }) } }),
          } as Parameters<typeof ctx.experimental.generate.text>[0])
        // (one word is enough; not every model can do without thinking)
        const answer = yield* model ? generate("none").pipe(Effect.catch(() => generate())) : generate()
        return answer.text
      }),
      { signal },
    )

  const checkerOf = (top: Session.Info) => {
    const known = checkers.get(top.id)
    if (known) return known
    const made = createAuto({ askModel: askModel(top), ...(ms && { ms }) } as Parameters<
      typeof createAuto
    >[0]) as Checker
    keep(checkers, top.id, made)
    return made
  }

  const inAuto = Effect.fnUntraced(function* (top: Session.Info, asked: Decide.Asked) {
    const known = Decide.auto(asked, root)
    if (known) return known
    const words = yield* said(top.id)
    for (const call of Decide.callsOf(asked, root)) {
      const { go, why } = yield* Effect.promise((signal) =>
        checkerOf(top).judge({ ...call, root, said: words }, signal),
      )
      if (!go) return { effect: "ask", why } satisfies Decide.Verdict
    }
    return { effect: "allow" } satisfies Decide.Verdict
  })

  const decide = Effect.fnUntraced(function* (line: Line, agent: string | undefined, asked: Decide.Asked) {
    const top = line[0]
    const isPlan = line.some((one, at) => (at === line.length - 1 ? (agent ?? one.agent) : one.agent) === "plan")
    if (isPlan || !Mode.isAuto(top.id)) return Decide.build(asked, root, isPlan)
    const verdict = yield* inAuto(top, asked)
    // (turned off while the check was thinking)
    if (!Mode.isAuto(top.id)) return Decide.build(asked, root)
    return verdict.effect === "ask"
      ? { ...verdict, why: `auto mode asks: ${verdict.why || "a rule says to ask"}` }
      : verdict
  })

  const evaluate = Effect.fnUntraced(function* (event: PermissionEvaluation) {
    const asked: Decide.Asked = {
      action: event.action,
      resources: event.resources,
      metadata: event.metadata,
      paths: event.paths,
      own: event.own,
      saved: event.saved,
      effect: event.effect,
      tool: event.source && tools.get(event.source.id),
    }
    const line = yield* lineOf(event.sessionID)
    const verdict: Decide.Verdict = yield* decide(line, event.agent, asked)
    // (a helper that checks works by itself: what needs a question, it goes without)
    if (verdict.effect === "ask" && (event.agent ?? line.at(-1)?.agent) === Ultra.CHECKER) {
      event.effect = "deny"
      event.message = "a helper that checks doesn't get this: go on without it"
      return
    }
    for (const path of Decide.existing(asked, root)) staysOld(path)
    if (verdict.effect === "ask") keep(asking, keyOf(event), asked)
    event.effect = verdict.effect
    if (verdict.why) event.message = verdict.why
    if (verdict.once) event.once = true
  })

  // First of all, and whatever goes wrong here ends in a question: without this hook everything is allowed.
  yield* ctx.permission.hook("evaluate", (event) =>
    evaluate(event).pipe(
      Effect.catchCause((cause) => {
        if (Cause.hasInterruptsOnly(cause)) return Effect.interrupt
        if (event.effect !== "deny") event.effect = "ask"
        event.once = true
        return Effect.logWarning("couldn't decide about a permission", { action: event.action, cause })
      }),
    ),
  )

  yield* ctx.tool.hook("execute.before", (event) => {
    keep(tools, event.id, event.tool)
    const command = (event.input as { command?: unknown } | undefined)?.command
    const refusal =
      (event.tool === "shell" && typeof command === "string" ? Root.refusal(command) : undefined) ??
      Decide.unopened(event.tool, event.input, root)
    return refusal ? Effect.fail(new Tool.Error({ message: refusal })) : Effect.void
  })

  yield* ctx.shell.hook("create.before", (event) =>
    Effect.sync(() => {
      Secrets.learn(event.env)
      delete event.env.LEPTOS_KEY
      delete event.env.LEPTOS_URL
      // (Leptos Code set it for itself, in cli/src/index.ts: the scripts of a project may count on the usual way)
      if (event.env.LEPTOS_HID_CURRENT_FOLDER) delete event.env.NoDefaultCurrentDirectoryInExePath
      delete event.env.LEPTOS_HID_CURRENT_FOLDER
    }),
  )

  yield* ctx.tool.hook("execute.after", (event) =>
    Effect.sync(() => {
      tools.delete(event.id)
      const path = (event.input as { path?: unknown } | undefined)?.path
      const isOutput = event.tool === "shell" || (typeof path === "string" && isPrinted(locate(root, path).real))
      const hide = isOutput ? Secrets.hide : Secrets.hideKnown
      if (event.status === "completed") {
        event.result = Secrets.each(event.result, hide)
        return
      }
      const message = hide(event.error.message)
      const metadata = Secrets.each(event.error.metadata, hide)
      if (message !== event.error.message || metadata !== event.error.metadata)
        event.error = new Tool.Error({ message, metadata, error: event.error.error })
    }).pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning("couldn't look for secrets in a result", { tool: event.tool, cause }),
      ),
    ),
  )

  // What waits for an answer when auto mode goes on is looked at again.
  const lookAgain = Effect.fnUntraced(function* (topID: string) {
    for (const [key, asked] of [...asking]) {
      const [sessionID] = JSON.parse(key) as [Session.ID]
      const line = yield* lineOf(sessionID)
      if (line[0].id !== topID) continue
      const request = (yield* ctx.permission.list({ sessionID })).find((one) => keyOf(one) === key)
      if (!request) {
        asking.delete(key)
        continue
      }
      const verdict = yield* decide(line, undefined, asked)
      if (verdict.effect === "allow")
        yield* ctx.permission.reply({ sessionID, requestID: request.id, decision: "once" })
    }
  })

  const rpc = yield* ctx.rpc
    .register(Mode.Definition, {
      get: ({ sessionID }) =>
        lineOf(sessionID as Session.ID).pipe(
          Effect.orDie,
          Effect.map(([top]) => ({ sessionID, auto: Mode.isAuto(top.id) })),
        ),
      set: ({ sessionID, auto }) =>
        Effect.gen(function* () {
          const [top] = yield* lineOf(sessionID as Session.ID).pipe(Effect.orDie)
          Mode.set(top.id, auto)
          return { sessionID: top.id, auto: Mode.isAuto(top.id) }
        }),
      getCheck: () => checkModel.pipe(Effect.map((model) => ({ model: model ?? null }))),
      setCheck: ({ model }) =>
        (model ? ctx.storage.set(CHECK_MODEL, model) : ctx.storage.remove(CHECK_MODEL)).pipe(Effect.as({ model })),
    })
    .pipe(Effect.orDie)

  const run = Effect.runForkWith(yield* Effect.context<never>())
  const tell = (sessionID: string, auto: boolean) => {
    run(rpc.events.emit("changed", { sessionID, auto }).pipe(Effect.ignoreCause))
    if (auto) run(lookAgain(sessionID).pipe(Effect.ignoreCause))
  }
  yield* Effect.acquireRelease(
    Effect.sync(() => Mode.watch(tell)),
    (stop) => Effect.sync(stop),
  )
  yield* ctx.event.subscribe({ types: ["session.deleted"] }).pipe(
    Stream.runForEach((event) =>
      Effect.sync(() => {
        checkers.delete(event.data.sessionID)
        Mode.turnOff(event.data.sessionID)
      }),
    ),
    Effect.ignoreCause,
    Effect.forkScoped({ startImmediately: true }),
  )
})
