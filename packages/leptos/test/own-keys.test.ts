import { afterEach, describe, expect, test } from "bun:test"
import { OwnKeys } from "../src/own-keys"

const open: { stop: (now: boolean) => unknown }[] = []
afterEach(() => void open.splice(0).forEach((server) => server.stop(true)))

function provider(id: string, answer: (request: Request) => Response) {
  const seen: { path: string; headers: Headers }[] = []
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: (request) => (seen.push({ path: new URL(request.url).pathname, headers: request.headers }), answer(request)),
  })
  open.push(server)
  return { seen, asked: { id, name: "Acme", baseURL: `http://127.0.0.1:${server.port}/v1` } }
}
const REFUSED = "Acme doesn't take this key"

describe("a key of your own", () => {
  test("is meant by the name of a provider or a word for it, and an address isn't", () => {
    expect(OwnKeys.providerOf("anthropic")).toBe("anthropic")
    expect(OwnKeys.providerOf(" Claude ")).toBe("anthropic")
    expect(OwnKeys.providerOf("gemini")).toBe("google")
    for (const address of ["leptos.example.com", "https://openai.example.com", "", "constructor"]) expect(OwnKeys.providerOf(address)).toBeUndefined()
  })

  test("is shown to the provider the way it wants to see it", async () => {
    const ok = () => Response.json({ data: [] })
    for (const [id, path, header, value] of [
      ["anthropic", "/v1/models", "x-api-key", "k-1"],
      ["google", "/v1/models", "x-goog-api-key", "k-1"],
      ["openrouter", "/v1/key", "authorization", "Bearer k-1"],
      ["openai", "/v1/models", "authorization", "Bearer k-1"],
    ]) {
      const { seen, asked } = provider(id, ok)
      expect(await OwnKeys.problemOf(asked, "k-1")).toBe("")
      expect(seen.map((one) => [one.path, one.headers.get(header)])).toEqual([[path, value]])
      expect(seen[0].path).not.toContain("k-1")
    }
  })

  test("is refused when the provider says it is wrong", async () => {
    expect(await OwnKeys.problemOf(provider("openai", () => new Response("", { status: 401 })).asked, "k")).toBe(REFUSED)
    expect(await OwnKeys.problemOf(provider("google", () => new Response("API key not valid.", { status: 400 })).asked, "k")).toBe(REFUSED)
    const { seen, asked } = provider("openai", () => new Response())
    for (const pasted of ["two words", "line\nX-Other: 1", "sleutel–é", ""]) expect(await OwnKeys.problemOf(asked, pasted)).toBe(REFUSED)
    expect(seen).toEqual([])
  })

  test("is kept when the provider can't say", async () => {
    for (const status of [400, 403, 404, 500]) expect(await OwnKeys.problemOf(provider("openai", () => new Response("no", { status })).asked, "k")).toBe("")
    expect(await OwnKeys.problemOf({ id: "openai", name: "Acme", baseURL: "http://127.0.0.1:9/v1" }, "k")).toBe("")
  })

  test("never goes along to another address", async () => {
    const other = provider("openai", () => new Response())
    const { asked } = provider("openai", () => Response.redirect(`${other.asked.baseURL}/models`, 302))
    expect(await OwnKeys.problemOf(asked, "k")).toBe("")
    expect(other.seen).toEqual([])
  })
})
