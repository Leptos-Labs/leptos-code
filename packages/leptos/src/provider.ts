import { define } from "@opencode/plugin/effect/plugin"
import { Model } from "@opencode/schema/model"
import { Effect, Schedule } from "effect"
import { Leptos } from "./rpc.js"
import { Launch } from "./launch.js"
import { SignIn } from "./signin.js"

export const PROVIDER = "leptos"
const LOOK_MS = 2_000
const MODELS_MS = 60_000
const EFFORTS = ["none", "low", "medium", "high", "xhigh", "max"]
const OLD_KEY = "the server doesn't take this key any more: /login makes a new one"

interface Listed {
  readonly id: string
  readonly display_name?: string
  readonly where?: string
  readonly tools?: boolean
  readonly vision?: boolean
  readonly context?: number
}

// (every folder that is open has its own plugin: one sign-in counts for all)
const waiting = new Set<() => void>()
const tellAll = () => waiting.forEach((look) => look())

async function modelsOf({ url, key }: SignIn.Account): Promise<readonly Listed[]> {
  const answer = await fetch(`${url}/v1/models`, { headers: { Authorization: `Bearer ${key}` }, redirect: "error", signal: AbortSignal.timeout(15_000) })
  if (answer.status === 401 || answer.status === 403) throw new Error(OLD_KEY)
  if (!answer.ok) throw new Error(`${url} answered ${answer.status}`)
  const { data } = (await answer.json()) as { data?: unknown }
  return Array.isArray(data) ? data.filter((one): one is Listed => typeof one?.id === "string" && one.id !== "") : []
}

/** The models of a Leptos server, and signing in to it. The only provider there is. */
export const LeptosPlugin = define({
  id: "leptos",
  effect: Effect.fn(function* (ctx) {
    const now = { account: SignIn.account(), stamp: SignIn.stamp(), models: [] as readonly Listed[], problem: "", asked: 0 }
    let signingIn: AbortController | undefined

    yield* ctx.provider.transform((providers) => {
      const { account, models } = now
      if (!account || !models.length) return
      providers.update(PROVIDER, (provider) => {
        provider.name = "Leptos"
        provider.activation = "enabled"
        provider.package = "@opencode/ai/providers/openai-compatible"
        provider.settings = { baseURL: `${account.url}/v1`, provider: PROVIDER, apiKey: account.key }
      })
      for (const one of models) {
        providers.models.update(PROVIDER, one.id, (model) => {
          model.modelID = Model.ID.make(one.id)
          model.name = one.where ? `${one.display_name || one.id} · ${one.where}` : one.display_name || one.id
          model.capabilities = { tools: one.tools ?? true, input: ["text", ...(one.vision ? ["image" as const] : [])], output: ["text"] }
          if (one.context && one.context > 0) model.limit.context = one.context
          // (the server leaves out a level that a model doesn't know)
          model.variants = EFFORTS.map((effort) => ({ id: Model.VariantID.make(effort), settings: { reasoningEffort: effort } }))
        })
      }
    })

    const look = Effect.fn("Leptos.look")(function* (force: boolean) {
      const stamp = SignIn.stamp()
      if (!force && stamp === now.stamp && Date.now() - now.asked < MODELS_MS) return
      const account = SignIn.account()
      const before = JSON.stringify([now.account, now.models])
      now.stamp = stamp
      now.asked = Date.now()
      const got = account ? yield* Effect.promise(() => modelsOf(account).then((models) => ({ models, problem: "" }), (e: Error) => ({ models: undefined, problem: e.message }))) : { models: [], problem: "" }
      const isSame = now.account?.url === account?.url && now.account?.key === account?.key
      // (a server that is away for a moment keeps its models)
      now.models = got.models ?? (isSame && got.problem !== OLD_KEY ? now.models : [])
      now.account = account
      now.problem = got.problem
      if (JSON.stringify([now.account, now.models]) !== before) yield* ctx.provider.reload()
    })

    const run = Effect.runForkWith(yield* Effect.context<never>())
    const again = () => void run(look(true))
    waiting.add(again)
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        waiting.delete(again)
        signingIn?.abort()
      }),
    )
    yield* look(true).pipe(Effect.andThen(look(false).pipe(Effect.repeat(Schedule.spaced(LOOK_MS)))), Effect.forkScoped({ startImmediately: true }))

    const rpc = yield* ctx.rpc
      .register(Leptos, {
        status: () =>
          Effect.sync(() => ({ url: now.account?.url ?? "", signedIn: now.account !== undefined, problem: now.problem, models: now.models.length })),
        signIn: ({ address }) =>
          Effect.promise(async () => {
            signingIn?.abort()
            const mine = (signingIn = new AbortController())
            try {
              const url = SignIn.addressOf(address)
              const { code, page, finish } = await SignIn.start(url, mine.signal)
              finish().then(
                (key) => {
                  SignIn.save({ url, key })
                  tellAll()
                  run(rpc.events.emit("signedIn", { url, problem: "" }).pipe(Effect.ignore))
                },
                (e: Error) => mine.signal.aborted || run(rpc.events.emit("signedIn", { url, problem: e.message }).pipe(Effect.ignore)),
              )
              return { code, page, problem: "" }
            } catch (e) {
              return { code: "", page: "", problem: mine.signal.aborted ? "stopped" : (e as Error).message }
            }
          }),
        stopSignIn: () => Effect.sync(() => (signingIn?.abort(), {})),
        signOut: () => Effect.sync(() => (SignIn.forget(), Launch.forgetKey(), tellAll(), {})),
      })
      .pipe(Effect.orDie)
  }),
})
