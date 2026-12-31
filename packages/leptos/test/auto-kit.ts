// Auto mode with a server that isn't real: `asks` gives what would be decided about one request.
import { beforeEach } from "bun:test"
import type { Context } from "@opencode/plugin/effect/plugin"
import type { PermissionEvaluation } from "@opencode/plugin/effect/permission"
import type { Permission } from "@opencode/schema/permission"
import { Effect, Exit, Scope, Stream } from "effect"
import { isAbsolute, join } from "node:path"
import { Auto } from "../src/auto.js"
import { Mode } from "../src/mode.js"
// (what it does to the home folder has to come before the rules look at it)
import { home, project } from "./rules-kit.js"

export const { root } = project(
  {
    "a.txt": "a\n",
    ".env": "KEY=hunter2\n",
    "sub/.env": "x\n",
    "node.js": "x\n",
    "package.json": '{"scripts":{"test":"vitest run"}}',
    ".git/config": "x\n",
  },
  home,
)
export const allow = (action: string, resource = "*"): Permission.Rule => ({ action, resource, effect: "allow" })
export const says = (effect: Permission.Effect, action: string, resource = "*"): Permission.Rule => ({
  action,
  resource,
  effect,
})

type Hook = (event: never) => Effect.Effect<void, unknown>
type Handler = (input: never) => Effect.Effect<Record<string, unknown>>
interface World {
  readonly hooks: Record<string, Hook>
  readonly rpc: Record<string, Handler>
  readonly prompts: Array<{ prompt: string; model?: { id: string; variant?: string } }>
  readonly replies: Array<{ requestID: string; decision: string }>
  readonly pending: Array<Record<string, unknown>>
  readonly emitted: unknown[]
  answer: (prompt: string) => Effect.Effect<{ text: string }, Error>
  agents: Record<string, string>
}
const parents: Record<string, string | undefined> = { child: "top", grandchild: "child" }
export let world: World
let scope: Scope.Closeable | undefined

export async function start(ms?: number) {
  if (scope) await Effect.runPromise(Scope.close(scope, Exit.void))
  const store = new Map<string, unknown>()
  world = {
    hooks: {},
    rpc: {},
    prompts: [],
    replies: [],
    pending: [],
    emitted: [],
    agents: {},
    answer: () => Effect.succeed({ text: "ALLOW" }),
  }
  const hook = (domain: string) => (name: string, callback: Hook) =>
    Effect.sync(() => {
      world.hooks[`${domain}.${name}`] = callback
    })
  const ctx = {
    location: { directory: root },
    permission: {
      hook: hook("permission"),
      list: ({ sessionID }: { sessionID: string }) =>
        Effect.sync(() => world.pending.filter((one) => one.sessionID === sessionID)),
      reply: (input: World["replies"][number]) => Effect.sync(() => void world.replies.push(input)),
    },
    tool: { hook: hook("tool") },
    shell: { hook: hook("shell") },
    session: {
      get: ({ sessionID }: { sessionID: string }) =>
        sessionID === "broken"
          ? Effect.die(new Error("no such session"))
          : Effect.sync(() => ({
              id: sessionID,
              parentID: parents[sessionID],
              agent: world.agents[sessionID] ?? "build",
              model: { id: "own", providerID: "leptos" },
            })),
    },
    storage: {
      get: (key: string) => Effect.sync(() => store.get(key)),
      set: (key: string, value: unknown) => Effect.sync(() => void store.set(key, value)),
      remove: (key: string) => Effect.sync(() => void store.delete(key)),
    },
    experimental: {
      generate: {
        text: (input: World["prompts"][number]) => {
          world.prompts.push(input)
          return world.answer(input.prompt)
        },
      },
    },
    rpc: {
      register: (_: unknown, handlers: Record<string, Handler>) =>
        Effect.sync(() => {
          Object.assign(world.rpc, handlers)
          return { events: { emit: (...event: unknown[]) => Effect.sync(() => void world.emitted.push(event)) } }
        }),
    },
    event: { subscribe: () => Stream.never },
  }
  scope = await Effect.runPromise(Scope.make())
  await Effect.runPromise(
    Auto.plugin(ctx as unknown as Context, { said: () => Effect.succeed(["run node.js for me"]), ms }).pipe(
      Scope.provide(scope),
    ),
  )
}
beforeEach(async () => {
  Mode.turnOff("top")
  await start()
})

let calls = 0
export async function asks(action: string, given: Partial<PermissionEvaluation> & { tool?: string } = {}) {
  const { tool, ...more } = given
  const id = `call-${++calls}`
  if (tool) await Effect.runPromise(world.hooks["tool.execute.before"]!({ id, tool, input: {} } as never))
  const event = {
    sessionID: "top",
    action,
    resources: ["*"],
    effect: "allow",
    source: { type: "tool", messageID: "m", id },
    ...more,
  } as PermissionEvaluation
  await Effect.runPromise(world.hooks["permission.evaluate"]!(event as never))
  return event
}
export const shell = (command: string, more: Partial<PermissionEvaluation> = {}) =>
  asks("shell", { resources: [command], metadata: { command, cwd: root }, ...more })
export const file = (action: string, path: string, more: Partial<PermissionEvaluation> = {}) =>
  asks(action, { resources: [path], paths: [isAbsolute(path) ? path : join(root, path)], ...more })
export const auto = (sessionID = "top") => Effect.runPromise(world.rpc.set!({ sessionID, auto: true } as never))

