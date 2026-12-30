import { expect, test } from "bun:test"
import { agent, renderLocal, session } from "../fixture/local"
import { json } from "../fixture/tui-client"
import { until } from "../fixture/turn"

const agents = [agent("build"), agent("plan"), agent("own")]

/** A server that keeps the mode by session, as the real one does. */
function server() {
  const modes: Record<string, boolean> = {}
  const told: unknown[] = []
  return {
    modes,
    told,
    async fetch(url: URL, request: Request) {
      if (!url.pathname.startsWith("/api/rpc/leptos.mode/")) return
      const { input } = (await request.json()) as { input: { sessionID: string; auto?: boolean } }
      if (url.pathname.endsWith("/set")) {
        modes[input.sessionID] = input.auto === true
        told.push(input)
      }
      return json({ output: { sessionID: input.sessionID, auto: modes[input.sessionID] === true } })
    },
  }
}

test("auto is a place in the row, after plan, and works as build", async () => {
  await using setup = await renderLocal({ agents, fetch: server().fetch })
  const row = () => [setup.local.agent.current()?.id, setup.local.auto.isOn()]
  const seen = [1, 1, 1, 1, -1, -1].map((direction) => {
    setup.local.agent.move(direction as 1 | -1)
    return row()
  })
  expect(seen).toEqual([
    ["plan", false],
    ["build", true],
    ["own", false],
    ["build", false],
    ["own", false],
    ["build", true],
  ])
})

test("the server is told, and a session keeps its own mode", async () => {
  const fake = server()
  await using setup = await renderLocal({ agents, sessions: [session("ses_a"), session("ses_b")], fetch: fake.fetch })
  await Promise.all([setup.data.session.sync("ses_a"), setup.data.session.sync("ses_b")])
  setup.route.navigate({ type: "session", sessionID: "ses_a" })
  setup.local.auto.set(true)
  await until(() => fake.modes.ses_a === true)
  setup.route.navigate({ type: "session", sessionID: "ses_b" })
  expect(setup.local.auto.isOn()).toBe(false)
  expect(setup.local.auto.isOn("ses_a")).toBe(true)
})

test("--auto is for the first session only", async () => {
  const fake = server()
  await using setup = await renderLocal({ agents, args: { auto: true }, fetch: fake.fetch })
  expect(setup.local.auto.isOn()).toBe(true)
  await setup.local.auto.begin("ses_new")()
  expect(fake.told).toEqual([{ sessionID: "ses_new", auto: true }])
  expect(setup.local.auto.isOn()).toBe(false)
  await setup.local.auto.begin("ses_later")()
  expect(fake.told).toHaveLength(1)
})
