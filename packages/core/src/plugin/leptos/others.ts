export * as LeptosOthersPlugin from "./others.js"

import { randomUUID } from "node:crypto"
import path from "node:path"
import { Others } from "@leptos/code/others"
import { define } from "@opencode/plugin/effect/plugin"
import type { Plugin as PluginDefinition } from "@opencode/plugin/effect/plugin"
import { Agent } from "@opencode/schema/agent"
import { Mcp } from "@opencode/schema/mcp"
import { AbsolutePath } from "@opencode/schema/schema"
import { Skill } from "@opencode/schema/skill"
import { Global } from "@opencode/util/global"
import { Effect, type Scope } from "effect"
import { Location } from "../../location.js"

// How long what was read from the disk is good enough: a skill that was just written is there with the next message.
const FRESH_MS = 5_000

// The plugins are the same in every folder: a change in one of them is told to all.
const everywhere = new Set<Effect.Effect<void>>()
const prepared = new Map<string, Others.Prepared>()

const says = (error: unknown) => (error instanceof Error ? error.message : String(error))

function serverConfig(server: Others.Server, isOn: boolean): Mcp.ServerConfig {
  const filled = (texts: Readonly<Record<string, string>>) =>
    Object.fromEntries(Object.entries(texts).map(([key, text]) => [key, Others.withVariables(text, process.env)]))
  if ("url" in server)
    return Mcp.RemoteConfig.make({
      type: "remote",
      url: Others.withVariables(server.url, process.env),
      headers: filled(server.headers),
      disabled: !isOn,
    })
  return Mcp.LocalConfig.make({
    type: "local",
    command: server.command.map((word) => Others.withVariables(word, process.env)),
    environment: filled(server.env),
    disabled: !isOn,
  })
}

const shownOf = ({ contents, ...one }: Others.Added): Others.Shown => ({
  name: one.name,
  from: one.from,
  isOn: one.isOn,
  isOwn: one.isOwn,
  wrong: one.wrong,
  usesServers: one.usesServers,
  about: Others.countOf({
    skill: contents.skills.length,
    command: contents.commands.length,
    agent: contents.helpers.length,
    "MCP server": contents.servers.length,
  }),
  servers: contents.servers.map(Others.serverLine),
})

/** Skills, commands, agents and MCP servers that others made for Claude Code or Cursor. Nothing of them runs by itself. */
export const Plugin: PluginDefinition<Global.Service | Location.Service | Scope.Scope> = define({
  id: "leptos.others",
  effect: Effect.fn(function* (ctx) {
    const global = yield* Global.Service
    const location = yield* Location.Service
    const project = location.directory
    const store = Others.createStore({ folder: path.join(global.data, "plugins-of-others"), home: global.home })

    const read = () => {
      const plugins = store.all(project)
      const contents = plugins.filter(({ isOn }) => isOn).map((one) => ({ ...one.contents, usesServers: one.usesServers }))
      return {
        skills: [...store.folders([project, location.project.directory]).skills, ...contents.flatMap(({ skills }) => skills)],
        commands: contents.flatMap(({ commands }) => commands),
        helpers: contents.flatMap(({ helpers }) => helpers),
        servers: contents.flatMap(({ servers, usesServers }) => servers.map((server) => ({ server, isOn: usesServers }))),
      }
    }
    const state = { now: read(), at: Date.now() }
    const refresh = Effect.gen(function* () {
      const next = read()
      state.at = Date.now()
      const { now } = state
      state.now = next
      const isOther = (key: keyof typeof next) => JSON.stringify(now[key]) !== JSON.stringify(next[key])
      if (isOther("skills")) yield* ctx.skill.reload()
      if (isOther("commands")) yield* ctx.command.reload()
      if (isOther("helpers")) yield* ctx.agent.reload()
      if (isOther("servers")) yield* ctx.mcp.reload()
    }).pipe(Effect.catchCause((cause) => Effect.logWarning("couldn't read the plugins of others", { cause })))
    yield* Effect.acquireRelease(
      Effect.sync(() => everywhere.add(refresh)),
      () => Effect.sync(() => everywhere.delete(refresh)),
    )
    yield* ctx.session.hook("prompt", () => (Date.now() - state.at < FRESH_MS ? Effect.void : refresh))

    yield* ctx.skill.transform((editor) => {
      for (const { id, about, file, text, byModel } of state.now.skills) {
        if (editor.get(id)) continue
        editor.add({
          id: Skill.ID.make(id),
          name: Skill.Name.make(id),
          description: about,
          path: AbsolutePath.make(file),
          content: text,
          ...(byModel ? {} : { autoinvoke: false }),
        })
      }
    })
    yield* ctx.command.transform((editor) => {
      for (const command of state.now.commands)
        editor.add({
          name: command.id,
          description: command.about,
          execute: ({ sessionID, prompt, delivery }) =>
            ctx.session
              .prompt({ ...prompt, sessionID, delivery, text: Others.commandText(command, prompt.text) })
              .pipe(Effect.asVoid),
        })
    })
    yield* ctx.agent.transform((editor) => {
      for (const { id, about, text, without } of state.now.helpers) {
        if (editor.get(id)) continue
        editor.update(id, (agent) => {
          agent.name = Agent.Name.make(id)
          agent.description = about
          agent.mode = "subagent"
          agent.system = text
          agent.permissions.push(...without.map((action) => ({ action, resource: "*", effect: "deny" as const })))
        })
      }
    })
    yield* ctx.mcp.transform((editor) => {
      for (const { server, isOn } of state.now.servers) if (!editor.get(server.id)) editor.set(server.id, serverConfig(server, isOn))
    })

    const tried = <A>(work: () => A | Promise<A>) =>
      Effect.tryPromise({ try: async () => work(), catch: says }).pipe(
        Effect.map((value) => ({ value, problem: "" })),
        Effect.catch((problem) => Effect.succeed({ value: undefined, problem })),
      )
    const changed = <A extends { problem: string }>(result: A) =>
      Effect.forEach([...everywhere], (one) => one, { discard: true }).pipe(Effect.as({ problem: result.problem }))

    yield* ctx.rpc
      .register(Others.Definition, {
        list: () => Effect.sync(() => ({ plugins: store.all(project).map(shownOf) })),
        search: ({ text }) =>
          tried(() => Others.search(text)).pipe(Effect.map(({ value, problem }) => value ?? { plugins: [], problem })),
        prepare: ({ what, name }) =>
          tried(() => (what === "add" ? store.prepareAdd(name, { project }) : store.prepareUpdate(name))).pipe(
            Effect.map(({ value, problem }) => {
              if (!value) return { key: "", name, lines: [], problem }
              const key = randomUUID()
              prepared.set(key, value)
              return { key, name: value.name, lines: value.lines, problem }
            }),
          ),
        answer: ({ key, yes }) =>
          tried(() => {
            const one = prepared.get(key)
            prepared.delete(key)
            if (yes && !one) throw new Error("this was asked before Leptos Code started again. Try again")
            if (yes) one?.keep()
            else one?.drop()
          }).pipe(Effect.flatMap(changed)),
        change: ({ name, what }) =>
          tried(() => {
            if (what === "remove") return store.remove(name, project)
            return store.change(name, what.startsWith("servers") ? "servers" : "plugin", what.endsWith("on"), project)
          }).pipe(Effect.flatMap(changed)),
      })
      .pipe(Effect.orDie)
  }),
})
