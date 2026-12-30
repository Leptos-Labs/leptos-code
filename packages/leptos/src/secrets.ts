export * as Secrets from "./secrets.js"

import { hide as hideIn, secretsOf } from "./auto/secrets.js"
import { SignIn } from "./signin.js"

// The values of telling variables in every environment a command got, for as long as the server runs.
const known = new Set<string>()
const MOST_KNOWN = 1000

export function learn(env: Record<string, string | undefined>) {
  const given = Object.fromEntries(Object.entries(env).filter(([, value]) => value !== undefined))
  for (const secret of secretsOf(given) as string[]) if (known.size < MOST_KNOWN) known.add(secret)
}
// (the key changes when somebody signs in)
const all = (): string[] => {
  const key = SignIn.account()?.key
  return secretsOf({}, key ? [...known, key] : [...known]) as string[]
}

/** For what a command printed: known secrets, and all that looks like one. */
export const hide = (text: string): string => hideIn(text, all())
/** For other tools: only known secrets, so a file of code is read as it is and can be edited. */
export const hideKnown = (text: string): string =>
  all().reduce((left, secret) => left.replaceAll(secret, "[hidden]"), text)

/** The same for every text in a value. Parts without a secret stay the same objects. */
export function each<T>(value: T, change: (text: string) => string): T {
  if (typeof value === "string") return change(value) as T
  if (Array.isArray(value)) {
    const next = value.map((one) => each(one, change))
    return next.some((one, at) => one !== value[at]) ? (next as T) : value
  }
  if (!value || typeof value !== "object" || Object.getPrototypeOf(value) !== Object.prototype) return value
  const next = Object.entries(value).map(([name, one]) => [name, each(one, change)] as const)
  return next.some(([name, one]) => one !== (value as Record<string, unknown>)[name])
    ? (Object.fromEntries(next) as T)
    : value
}
