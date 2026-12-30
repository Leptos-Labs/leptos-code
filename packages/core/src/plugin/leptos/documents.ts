export * as LeptosDocumentsPlugin from "./documents.js"

import path from "node:path"
import { fileURLToPath } from "node:url"
import { Documents } from "@leptos/code/documents"
import { ToolFailure } from "@opencode/ai/effect"
import { define } from "@opencode/plugin/effect/plugin"
import type { Plugin as PluginDefinition } from "@opencode/plugin/effect/plugin"
import type { PromptInput } from "@opencode/schema/prompt-input"
import { Tool } from "@opencode/schema/tool"
import { FSUtil } from "@opencode/util/fs-util"
import { Effect, type Scope, type Types } from "effect"
import type { Files } from "../../environment/index.js"
import { ReadToolFileSystem } from "../../tool/read-filesystem.js"

type Attached = Types.DeepMutable<PromptInput.FileAttachment>

const whyNot = (error: unknown) => (error instanceof Documents.Unreadable ? error.message : "something went wrong")

const textOf = (bytes: Uint8Array, kind: string) =>
  Effect.tryPromise({ try: () => Documents.documentText(bytes, kind), catch: whyNot })

/** The files as the read tool sees them: a document is the text that is in it. */
export const asText = Effect.fnUntraced(function* (files: Files, file: string, shown: string) {
  const kind = Documents.documentKind(file)
  if (!kind) return files
  const isFile = yield* files.read(file, { offset: 0, length: 0 }).pipe(
    Effect.as(true),
    Effect.catchTag("Environment.WrongKind", () => Effect.succeed(false)),
  )
  if (!isFile) return files
  const failed = (why: string) => new ToolFailure({ message: `${shown} can't be read: ${why}` })
  const { info, bytes } = yield* files.read(file, { offset: 0, length: Documents.BIGGEST_DOCUMENT + 1 })
  const text = Buffer.from(yield* textOf(bytes, kind).pipe(Effect.mapError(failed)))
  const asked: Files = {
    ...files,
    read: (_, range) =>
      Effect.succeed({
        info: { ...info, size: text.length },
        bytes: range ? text.subarray(range.offset, range.offset + range.length) : text,
      }),
  }
  return asked
})

function placeOf(file: Attached) {
  if (!file.uri.startsWith("file:")) return undefined
  try {
    const url = new URL(file.uri)
    url.search = url.hash = ""
    return fileURLToPath(url)
  } catch {
    return undefined
  }
}

function dataOf(uri: string) {
  const comma = uri.indexOf(",")
  return uri.startsWith("data:") && uri.slice(0, comma).endsWith(";base64") ? Buffer.from(uri.slice(comma + 1), "base64") : undefined
}

const MOST = { bytes: ReadToolFileSystem.MAX_READ_BYTES, lines: ReadToolFileSystem.MAX_READ_LINES }

/** Models take text and pictures: a document that goes along with a message goes as the text in it. */
const attached = Effect.fnUntraced(function* (fs: FSUtil.Interface, file: Attached) {
  const place = placeOf(file)
  const kind = Documents.documentKind(place ?? file.name ?? "") ?? (file.uri.startsWith("data:application/pdf") ? "pdf" : undefined)
  if (!kind) return file
  const bytes = place === undefined ? dataOf(file.uri) : yield* fs.readFile(place).pipe(Effect.orElseSucceed(() => undefined))
  if (!bytes) return file
  const source = file.source ?? (place === undefined ? { type: "inline" as const } : { type: "uri" as const, uri: file.uri })
  const from = source.type === "uri" ? placeOf({ uri: source.uri }) : undefined
  const text = yield* textOf(bytes, kind).pipe(
    Effect.map((whole) => (from === undefined ? whole : Documents.firstPart(whole, MOST, from))),
    Effect.catch((why) => Effect.succeed(`[This document can't be read: ${why}. Tell the user.]`)),
  )
  const name = file.name ?? (place === undefined ? undefined : path.basename(place))
  return { ...file, name, source, uri: `data:text/plain;base64,${Buffer.from(text).toString("base64")}` }
})

const isWriting = (tool: string) => tool === "write" || tool === "edit"

export const Plugin: PluginDefinition<FSUtil.Service | Scope.Scope> = define({
  id: "leptos.documents",
  effect: Effect.fn(function* (ctx) {
    const fs = yield* FSUtil.Service
    yield* ctx.session.hook("prompt", (event) =>
      Effect.gen(function* () {
        if (!event.prompt.files?.length) return
        event.prompt.files = yield* Effect.forEach(event.prompt.files, (file) => attached(fs, file))
      }),
    )
    // Now that a document reads like text, a model may try to change it like text, which would spoil it.
    yield* ctx.tool.hook("execute.before", (event) => {
      const file = (event.input as { path?: unknown } | null)?.path
      const kind = isWriting(event.tool) && typeof file === "string" ? Documents.documentKind(file) : undefined
      if (!kind || (kind === "pdf" && event.tool === "write")) return Effect.void
      return Effect.fail(
        new Tool.Error({ message: `${file} isn't a text file, and writing text to it would spoil it: use a program that knows .${kind} files` }),
      )
    })
  }),
})
