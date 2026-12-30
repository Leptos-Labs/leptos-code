export * as Others from "./others.js"

import { Rpc } from "@opencode/plugin/rpc"
import { Schema } from "effect"
import { knownPlugins } from "./others/fetch.js"

export { createStore, serverLine, type Added, type Prepared, type Store } from "./others/store.js"
export { commandText, withVariables, type Server } from "./others/read.js"

const io = Schema.toStandardSchemaV1
const Text = Schema.String
const Problem = Schema.Struct({ problem: Text })

export const Shown = Schema.Struct({
  name: Text,
  from: Text,
  isOn: Schema.Boolean,
  isOwn: Schema.Boolean,
  wrong: Text,
  /** how much of what it has */
  about: Text,
  /** what its MCP servers start or call */
  servers: Schema.Array(Text),
  usesServers: Schema.Boolean,
})
export type Shown = typeof Shown.Type

/** What the screen asks of the plugins of others. A `problem` is for the user to read; empty when it went well. */
export const Definition = Rpc.define({
  id: "leptos.others",
  methods: {
    list: { input: io(Schema.Struct({})), output: io(Schema.Struct({ plugins: Schema.Array(Shown) })) },
    search: {
      input: io(Schema.Struct({ text: Text })),
      output: io(Schema.Struct({ plugins: Schema.Array(Schema.Struct({ name: Text, about: Text })), problem: Text })),
    },
    /** Gets a plugin, or a newer version of it, and tells what is in it. Nothing is added before `answer`. */
    prepare: {
      input: io(Schema.Struct({ what: Schema.Literals(["add", "update"]), name: Text })),
      output: io(Schema.Struct({ key: Text, name: Text, lines: Schema.Array(Text), problem: Text })),
    },
    answer: { input: io(Schema.Struct({ key: Text, yes: Schema.Boolean })), output: io(Problem) },
    change: {
      input: io(Schema.Struct({ name: Text, what: Schema.Literals(["on", "off", "servers on", "servers off", "remove"]) })),
      output: io(Problem),
    },
  },
  events: {},
})

const plural = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`
export const countOf = (counts: Readonly<Record<string, number>>) =>
  Object.entries(counts)
    .flatMap(([one, n]) => (n ? [plural(n, one)] : []))
    .join(", ")

export async function search(text: string) {
  const { plugins, wrong } = await knownPlugins()
  const words = text.toLowerCase().split(/\s+/).filter(Boolean)
  const fits = plugins.filter(({ name, about }) => words.every((word) => `${name} ${about}`.toLowerCase().includes(word)))
  const isNamed = ({ name }: { name: string }) => words.some((word) => name.toLowerCase().includes(word))
  const sorted = [...fits.filter(isNamed), ...fits.filter((one) => !isNamed(one))]
  return { plugins: sorted.map(({ name, about, catalog }) => ({ name: `${name}@${catalog}`, about })), problem: wrong.join("; ") }
}
