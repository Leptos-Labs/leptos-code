import { expect, test } from "bun:test"
import { Talk, type Ask, type Snapshot, type TalkEvent, type Told } from "../../src/remote/talk.js"

const NOTHING: Snapshot = { messages: [], inbox: [], isRunning: false, asks: [] }
const event = (type: string, data: object) => ({ id: `evt_${type}`, type, data: { sessionID: "ses_a", ...data } }) as unknown as TalkEvent
const says = (id: string, text: string) => [
  event("session.inbox.enqueued", { inboxID: id, item: { id, type: "user", payload: { text } } }),
  event("session.inbox.delivered", { inboxID: id }),
]
const text = (what: "started" | "delta" | "ended", more: object = {}) => event(`session.text.${what}`, { assistantMessageID: "msg_b", ordinal: 0, ...more })
const calls = (id: string, command: string) => [
  event("session.tool.input.started", { assistantMessageID: "msg_b", id, name: "shell" }),
  event("session.tool.called", { assistantMessageID: "msg_b", id, input: { command } }),
]
const ask = (requestID: string, more: Partial<Ask> = {}): Ask => ({ requestID, sessionID: "ses_a", label: `run ${requestID}`, lines: [], always: "ls *", offersAlways: true, isWhole: true, ...more })
const user = (id: string, words: string) => ({ id, type: "user", text: words, time: {} }) as never
const answer = (id: string, words: string) => ({ id, type: "assistant", content: [{ type: "text", text: words }], time: {} }) as never

function talk(snapshot = NOTHING) {
  const told: Told[] = []
  const one = new Talk((event) => void told.push(event), "ses_a", "/work")
  one.hold()
  one.replay(snapshot)
  told.length = 0
  return { one, told, feed: (events: TalkEvent[]) => events.forEach((event) => one.on(event)), types: () => told.map((event) => event.type) }
}

test("a turn as it happens", () => {
  const { told, feed } = talk()
  feed([event("session.execution.started", {}), ...says("msg_a", "hi"), text("started"), text("delta", { delta: "Hel" }), text("delta", { delta: "lo" }), text("ended", { text: "Hello" })])
  feed([...calls("c1", "ls"), event("session.tool.success", { assistantMessageID: "msg_b", id: "c1", content: [{ type: "text", text: "a.ts" }] }), event("session.execution.succeeded", {})])
  expect(told.map(({ type, text, state, how, result }) => [type, text ?? state ?? how, result].filter((one) => one !== undefined))).toEqual([
    ["user", "hi"],
    ["text", "Hel"],
    ["text", "lo"],
    ["tool", "running"],
    ["tool", "done", "a.ts"],
    ["end", "answered"],
  ])
})

test("following from the middle of a text brings all of it at its end", () => {
  const { told, feed } = talk({ ...NOTHING, isRunning: true })
  feed([text("delta", { delta: "lo" }), text("ended", { text: "Hello" })])
  expect(told).toEqual([{ type: "text", id: "msg_b.text.0", text: "Hello" }])
})

test("what happened while the talk was read again is told once", () => {
  const { one, told } = talk()
  one.hold()
  for (const event of [...says("msg_a", "hi"), text("started"), text("delta", { delta: "Hello" }), text("ended", { text: "Hello" })]) one.on(event)
  one.replay({ ...NOTHING, isRunning: true, messages: [user("msg_a", "hi"), answer("msg_b", "Hello")] })
  expect(told.map(({ type, text }) => [type, text])).toEqual([["reset", undefined], ["user", "hi"], ["text", "Hello"]])
})

test("words of an answer that still goes on survive a new start", () => {
  const { one, told, feed } = talk()
  feed([event("session.execution.started", {}), ...says("msg_a", "hi"), text("started"), text("delta", { delta: "Hel" })])
  told.length = 0
  one.hold()
  one.on(text("delta", { delta: "lo" }))
  one.replay({ ...NOTHING, isRunning: true, messages: [user("msg_a", "hi")] })
  expect(told.filter(({ type }) => type === "text").map(({ text }) => text)).toEqual(["Hel", "lo"])
})

test("a message that was taken back is gone, with all after it", () => {
  const { one, told } = talk()
  one.hold()
  one.replay({ ...NOTHING, messages: [user("msg_a", "one"), answer("msg_b", "1"), user("msg_c", "two"), answer("msg_d", "2")], until: "msg_c" })
  expect(told.map(({ type }) => type)).toEqual(["reset", "user", "text", "end"])
})

test("a question sits on its step, and an answer is for that one", () => {
  const { one, told, feed } = talk()
  feed([event("session.execution.started", {}), ...calls("c1", "ls"), ...calls("c2", "pwd")])
  one.ask(ask("per_1", { call: { messageID: "msg_b", id: "c1" } }))
  one.ask(ask("per_2", { call: { messageID: "msg_b", id: "c2" } }))
  expect(told.filter(({ type }) => type === "ask").map(({ id }) => id)).toEqual(["msg_b.c1", "msg_b.c2"])
  expect(one.answer("msg_b.c2", "once")).toMatchObject({ decision: "once", ask: { requestID: "per_2" } })
  expect(one.answer("msg_b.c1", "always")).toMatchObject({ decision: "always", ask: { requestID: "per_1" } })
  expect(one.answer("msg_b.c3", "once")).toBeUndefined()
  one.asked("per_1", "once")
  expect(one.answer("msg_b.c1", "once")).toBeUndefined()
  expect(told.slice(-2)).toMatchObject([{ type: "asked", choice: "once" }, { type: "tool", id: "msg_b.c1", state: "running" }])
})

test("a question that wasn't shown in full can only be refused, and is asked again", () => {
  const { one, told } = talk()
  one.ask(ask("per_1", { isWhole: false }))
  expect(told[0]).toMatchObject({ type: "ask", cut: true })
  told.length = 0
  expect(one.answer("per_1", "once")).toBeUndefined()
  expect(one.answer("per_1", "always")).toBeUndefined()
  expect(told.map(({ type }) => type)).toEqual(["note", "ask", "note", "ask"])
  expect(one.answer("per_1", "no")).toMatchObject({ decision: "reject" })
})

test("always is once, where it can't be kept", () => {
  const { one } = talk()
  one.ask(ask("per_1", { offersAlways: false }))
  expect(one.answer("per_1", "always")).toMatchObject({ decision: "once" })
})

test("a refused step ends as refused", () => {
  const { one, told, feed } = talk()
  feed([event("session.execution.started", {}), ...calls("c1", "ls")])
  one.ask(ask("per_1", { call: { messageID: "msg_b", id: "c1" } }))
  one.asked("per_1", "reject")
  feed([event("session.tool.failed", { assistantMessageID: "msg_b", id: "c1", error: { type: "x", message: "declined" } })])
  expect(told.at(-1)).toMatchObject({ type: "tool", state: "refused" })
})

test("a helper's question outlives the end of the answer", () => {
  const { one, told, feed } = talk()
  feed([event("session.execution.started", {}), ...says("msg_a", "hi")])
  one.ask(ask("per_1", { sessionID: "ses_helper" }))
  one.ask(ask("per_2"))
  feed([event("session.execution.succeeded", {})])
  expect(told.slice(-2)).toMatchObject([{ type: "end" }, { type: "ask", id: "per_1" }])
  expect(one.answer("per_2", "once")).toBeUndefined()
  one.asked("per_1", "once")
  expect(told.at(-1)).toMatchObject({ type: "end" })
})
