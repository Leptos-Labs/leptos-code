export * as OwnKeys from "./own-keys.js"

import { Rpc } from "@opencode/plugin/rpc"
import { Schema } from "effect"

const CHECK_MS = 10_000

/** Who /login takes a key of your own for, in the order it lists them, with other words people look them up by. */
export const PROVIDERS: Readonly<Record<string, readonly string[]>> = {
  anthropic: ["claude"],
  openai: ["chatgpt", "gpt"],
  google: ["gemini"],
  openrouter: [],
  mistral: [],
  xai: ["grok", "spacexsi"],
  deepseek: [],
  groq: [],
  cerebras: [],
  togetherai: ["together"],
  "fireworks-ai": ["fireworks"],
  moonshotai: ["moonshot", "kimi"],
  zai: ["z.ai", "glm"],
  minimax: [],
  alibaba: ["qwen", "dashscope"],
  huggingface: ["hugging face"],
  "ollama-cloud": ["ollama"],
}

/** The provider that somebody means with this word, if it is one. */
export function providerOf(text: string) {
  const word = text.trim().toLowerCase()
  return Object.keys(PROVIDERS).find((id) => id === word || PROVIDERS[id].includes(word))
}

const io = Schema.toStandardSchemaV1
export const Definition = Rpc.define({
  id: "leptos.keys",
  methods: {
    /** Asks the provider whether it takes the key. `problem` is empty when it does, and when it couldn't be asked. */
    check: {
      input: io(Schema.Struct({ provider: Schema.String, key: Schema.String })),
      output: io(Schema.Struct({ problem: Schema.String })),
    },
  },
  events: {},
})

export interface Asked {
  readonly id: string
  readonly name: string
  readonly baseURL: string
}

function question({ id, baseURL }: Asked, key: string): [url: string, headers: Record<string, string>] {
  if (id === "anthropic") return [`${baseURL}/models`, { "x-api-key": key, "anthropic-version": "2023-06-01" }]
  if (id === "google") return [`${baseURL}/models`, { "x-goog-api-key": key }]
  // (OpenRouter shows its models to everybody)
  return [`${baseURL}/${id === "openrouter" ? "key" : "models"}`, { Authorization: `Bearer ${key}` }]
}

export async function problemOf(provider: Asked, key: string) {
  const refused = `${provider.name} doesn't take this key`
  // (a header can't hold it: something else was pasted)
  if (!/^[\x21-\x7e]+$/.test(key)) return refused
  const [url, headers] = question(provider, key)
  try {
    const answer = await fetch(url, { headers, redirect: "error", signal: AbortSignal.timeout(CHECK_MS) })
    // (Google and xAI call a wrong key a bad request. 403 is a key that works, but may not list the models)
    if (answer.status === 401 || (answer.status === 400 && /api.?key/i.test(await answer.text()))) return refused
  } catch {}
  return ""
}
