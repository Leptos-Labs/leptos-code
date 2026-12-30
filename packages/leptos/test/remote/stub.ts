/** The routes of server/remote.js that the terminal's side uses, and what the website would send. */
export interface Told {
  readonly n: number
  readonly type: string
  readonly [key: string]: any
}

export function stub() {
  const sessions = new Map<string, { info: Record<string, any>; events: Told[]; line?: ReadableStreamDefaultController<string>; queue: string[] }>()
  const closed: string[] = []
  const keys = new Set(["lp-one"])
  let count = 0
  let c = 0
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    idleTimeout: 0,
    async fetch(request) {
      const [, , , id, what] = new URL(request.url).pathname.split("/")
      const key = request.headers.get("authorization")?.slice("Bearer ".length) ?? ""
      if (!keys.has(key)) return Response.json({ error: { message: "no" } }, { status: 401 })
      if (!id) {
        const made = `rs${String(++count).padStart(30, "0")}`
        sessions.set(made, { info: await request.json(), events: [], queue: [] })
        return Response.json({ id: made })
      }
      const session = sessions.get(id)
      if (request.method === "DELETE") {
        closed.push(id)
        sessions.delete(id)
        return Response.json({ ok: true })
      }
      if (!session) return Response.json({ error: { message: "gone" } }, { status: 404 })
      if (what === "events") {
        const { events, info } = await request.json()
        session.events.push(...events)
        Object.assign(session.info, info)
        return Response.json({ ok: true })
      }
      const stream = new ReadableStream<string>({
        start(line) {
          session.line = line
          line.enqueue(": hi\n\n")
          for (const one of session.queue.splice(0)) line.enqueue(one)
        },
      })
      return new Response(stream.pipeThrough(new TextEncoderStream() as never), { headers: { "Content-Type": "text/event-stream" } })
    },
  })
  const last = () => [...sessions.keys()].at(-1) ?? ""
  return {
    url: `http://127.0.0.1:${server.port}`,
    sessions,
    closed,
    keys,
    last,
    events: (id = last()) => sessions.get(id)?.events ?? [],
    info: (id = last()) => sessions.get(id)?.info ?? {},
    /** A command as the website's: an answer names the question it saw. */
    command(command: Record<string, unknown>, id = last()) {
      const session = sessions.get(id)!
      const ask = command.type === "answer" ? session.events.findLast((one) => one.type === "ask" && (!command.ask || one.id === command.ask)) : undefined
      const line = `data: ${JSON.stringify({ c: ++c, ...(ask && { ask: ask.id, n: ask.n }), ...command })}\n\n`
      if (session.line) session.line.enqueue(line)
      else session.queue.push(line)
    },
    forget: () => {
      for (const { line } of sessions.values()) line?.close()
      sessions.clear()
    },
    stop: () => server.stop(true),
  }
}

export async function until<A>(what: () => A, most = 4000) {
  for (const end = Date.now() + most; ; await Bun.sleep(5)) {
    const value = what()
    if (value) return value
    if (Date.now() > end) throw new Error(`waited too long for ${what}`)
  }
}
