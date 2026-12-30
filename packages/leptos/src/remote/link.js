// Copied from the Leptos CLI (cli/remote.js) with only the words for signing in changed: both speak the same protocol with the server (server/remote.js there).
// A session shared with the website: this terminal calls out, nothing listens here.
import { readSse } from "./sse.js";

const PACE = { batch: 100, beat: 20_000, silence: 45_000, first: 1000, most: 30_000, call: 30_000, goodbye: 1000 };
const BATCH_EVENTS = 400;
const BATCH_CHARS = 250_000;
const EVENT_CHARS = 100_000;
const RESULT_CHARS = 20_000;
const MOST_LINES = 590;
const KEPT_CHARS = 4_000_000;
const COMMANDS = new Set(["say", "stop", "answer", "new", "set", "do"]);
const CHOICES = new Set(["once", "always", "no"]);
const GROWS = new Set(["text", "thought"]);

const REASONS = {
  key: "the server doesn't take this key any more: /login makes a new one",
  gone: "the server doesn't have this session any more (it restarted, or this computer was away too long)",
  old: "this Leptos can't show sessions on its website yet: it needs an update",
  full: "too many sessions are shared already",
  moved: "the server's address points somewhere else: sign in with the new one",
};

const sizeOf = (event) => JSON.stringify(event).length;
const short = (value, most) => (value.length > most ? `${value.slice(0, most)}\n…` : value);
function fewer(lines) {
  let left = EVENT_CHARS;
  const some = [];
  for (const line of lines) {
    const { text, kind } = typeof line === "string" ? { text: line, kind: "" } : line;
    left -= String(text ?? "").length + 20;
    if (some.length >= MOST_LINES || left < 0) return [...some, { text: "…", kind: "dim" }];
    some.push({ text: String(text ?? ""), kind: kind || "" });
  }
  return some;
}
function fitting(event) {
  const made = { ...event };
  if ("text" in event) made.text = short(String(event.text ?? ""), EVENT_CHARS);
  if (typeof event.result === "string") made.result = short(event.result, RESULT_CHARS);
  if (Array.isArray(event.lines)) {
    made.lines = fewer(event.lines);
    if (made.lines.length !== event.lines.length || made.lines.at(-1)?.text !== (event.lines.at(-1)?.text ?? event.lines.at(-1))) made.cut = true;
  }
  return made;
}
const sleep = (ms, signal) => new Promise((resolve) => {
  if (signal.aborted) return void resolve();
  const timer = setTimeout(done, ms);
  timer.unref?.();
  function done() {
    clearTimeout(timer);
    signal.removeEventListener("abort", done);
    resolve();
  }
  signal.addEventListener("abort", done);
});

// onState(state, why, code): code is a key of REASONS, "refused" or "closed" when state is "off".
// instead: the id of a session this one comes in the place of.
// { type: "sync" } asks for the whole talk again: a "reset", then every event of it. It comes once at the
// start, and after a long time without a line, when more happened than is kept here.
export function openRemote({ base, key, info: about = {}, instead = "", onCommand = () => {}, onState = () => {}, pace = {} }) {
  const time = { ...PACE, ...pace };
  const root = `${base.replace(/\/+$/, "")}/v1/remote`;
  const over = new AbortController();
  const asks = new Map();
  let id = "";
  let state = "";
  let n = 0;
  let queue = [];
  let kept = 0;
  let sentUpTo = 0;
  let changed = null;
  let lost = false;
  let seen = 0;
  let seenTold = 0;
  let sending = false;
  let timer = null;
  let beat = null;
  const down = new Set();

  function tell(next, why = "", code = "") {
    if (state === next || state === "off") return;
    state = next;
    try { onState(next, why, code); } catch { /* the chat goes on */ }
  }
  function give(command) {
    try { onCommand(command); } catch { /* the chat goes on */ }
  }
  function stop(code, why = REASONS[code]) {
    if (over.signal.aborted) return;
    over.abort();
    clearTimeout(timer);
    clearInterval(beat);
    queue = [];
    tell("off", why, code);
  }
  function line(part, why) {
    if (why) down.add(part);
    else down.delete(part);
    if (!over.signal.aborted && id) tell(down.size ? "retrying" : "on", why);
  }

  async function call(method, path, body, signal = AbortSignal.any([over.signal, AbortSignal.timeout(time.call)])) {
    const response = await fetch(`${root}${path}`, {
      method, redirect: "manual", signal,
      headers: { Authorization: `Bearer ${key}`, ...(body ? { "Content-Type": "application/json" } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    if (response.ok) return response;
    const said = await response.json().catch(() => null);
    if (response.status >= 300 && response.status < 400) stop("moved");
    else if (response.status === 401 || response.status === 403) stop("key");
    else if (response.status === 404) stop(id ? "gone" : "old");
    else if (response.status === 409) stop("full", said?.error?.message);
    else if (response.status >= 400 && response.status < 500 && response.status !== 429 && response.status !== 408) stop("refused", said?.error?.message || `the server said ${response.status}`);
    throw new Error(`the server said ${response.status}`);
  }

  // Tries until it works, waiting longer each time.
  async function insist(part, attempt) {
    for (let wait = time.first; !over.signal.aborted; wait = Math.min(time.most, wait * 2)) {
      try {
        return await attempt();
      } catch (e) {
        if (over.signal.aborted) return null;
        line(part, e.cause?.code || e.message);
        if (!id) tell("retrying", e.cause?.code || e.message);
        await sleep(wait * (0.8 + Math.random() * 0.4), over.signal);
      }
    }
    return null;
  }

  function nextBatch() {
    const events = [];
    let chars = 0;
    for (const { event, size } of queue) {
      if (events.length && (events.length >= BATCH_EVENTS || chars + size > BATCH_CHARS)) break;
      events.push(event);
      chars += size;
    }
    return events;
  }
  async function flush(always = false) {
    if (sending || !id || over.signal.aborted) return;
    sending = true;
    for (let must = always; !over.signal.aborted && (must || queue.length || changed || seen > seenTold); must = false) {
      const events = nextBatch();
      const news = changed;
      const told = seen;
      sentUpTo = events.at(-1)?.n ?? sentUpTo;
      const answer = await insist("events", async () => (await call("POST", `/${id}/events`, { events, seen: told, ...(news ? { info: news } : {}) })).json());
      if (!answer) break;
      line("events");
      seenTold = told;
      if (changed === news) changed = null;
      while (queue.length && queue[0].event.n <= (events.at(-1)?.n ?? 0)) kept -= queue.shift().size;
      if (lost) {
        lost = false;
        give({ type: "sync" });
      }
    }
    sending = false;
  }
  function soon() {
    if (timer || over.signal.aborted) return;
    timer = setTimeout(() => {
      timer = null;
      void flush();
    }, time.batch);
    timer.unref?.();
  }

  function take({ c, ...command }) {
    if (!Number.isSafeInteger(c) || c <= seen) return;
    seen = c;
    soon();
    if (!COMMANDS.has(command.type)) return;
    if (command.type === "say") {
      if (typeof command.text === "string" && command.text) give({ type: "say", text: command.text, ...(typeof command.from === "string" && command.from && { from: command.from }) });
    } else if (command.type === "answer") {
      // Only for the question it was given to, and only while that still waits.
      if (!CHOICES.has(command.choice) || !asks.has(command.ask) || asks.get(command.ask) !== command.n) return;
      asks.delete(command.ask);
      give({ type: "answer", ask: command.ask, choice: command.choice });
    } else if (command.type === "set") {
      const { model, effort } = command;
      give({ type: "set", ...(typeof model === "string" && model && { model }), ...(typeof effort === "string" && { effort }) });
    } else if (command.type === "do") {
      if (typeof command.id === "string") give({ type: "do", id: command.id, text: typeof command.text === "string" ? command.text : "" });
    } else give({ type: command.type });
  }
  async function listenOnce() {
    const quiet = new AbortController();
    let watch = null;
    const heard = () => {
      clearTimeout(watch);
      watch = setTimeout(() => quiet.abort(new Error("the line went quiet")), time.silence);
      watch.unref?.();
    };
    heard();
    try {
      const response = await call("GET", `/${id}/commands?after=${seen}`, null, AbortSignal.any([over.signal, quiet.signal]));
      line("commands");
      const decoder = new TextDecoder();
      let text = "";
      for await (const chunk of response.body) {
        heard();
        const { events, rest } = readSse(text + decoder.decode(chunk, { stream: true }));
        text = rest;
        for (const { data } of events) if (data) take(data);
      }
    } finally {
      clearTimeout(watch);
    }
  }
  async function listen() {
    while (!over.signal.aborted) {
      const started = Date.now();
      await insist("commands", listenOnce);
      if (Date.now() - started < time.first) await sleep(time.first, over.signal);
    }
  }

  const drop = (session) => fetch(`${root}/${session}`, {
    method: "DELETE", redirect: "manual", headers: { Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(time.goodbye),
  }).catch(() => {});

  async function start() {
    if (/^[\w-]{20,100}$/.test(instead)) await drop(instead);
    const aboutWithoutCommands = () => ({ ...about, commands: undefined });
    const opened = await insist("open", async () => (await call("POST", "", aboutWithoutCommands())).json());
    if (!opened || over.signal.aborted) return;
    if (typeof opened.id !== "string" || !/^[\w-]{20,100}$/.test(opened.id)) return stop("old");
    id = opened.id;
    if (about.commands) changed = { ...changed, commands: about.commands };
    down.clear();
    tell("on");
    give({ type: "sync" });
    beat = setInterval(() => void flush(true), time.beat);
    beat.unref?.();
    void flush();
    void listen();
  }

  function send(event) {
    if (over.signal.aborted || !event?.type) return;
    if (GROWS.has(event.type) && event.text?.length > EVENT_CHARS) {
      for (let at = 0; at < event.text.length; at += EVENT_CHARS) send({ ...event, text: event.text.slice(at, at + EVENT_CHARS) });
      return;
    }
    try {
      n += 1;
      if (event.type === "ask") asks.set(event.id, n);
      else if (event.type === "asked" || (event.type === "tool" && event.state !== "asking")) asks.delete(event.id);
      else if (event.type === "end" || event.type === "reset") asks.clear();
      if (event.type === "reset") {
        // What was still to be sent is of the talk that has ended.
        queue = queue.filter((one) => one.event.n <= sentUpTo);
        kept = queue.reduce((sum, one) => sum + one.size, 0);
        lost = false;
      }
      if (lost) return;
      const last = queue.at(-1);
      if (GROWS.has(event.type) && last && last.event.n > sentUpTo && last.event.type === event.type && last.event.id === event.id
        && last.event.text.length + String(event.text ?? "").length < EVENT_CHARS) {
        const more = String(event.text ?? "");
        last.event = { ...last.event, n, text: last.event.text + more };
        last.size += more.length;
        kept += more.length;
      } else {
        const made = { ...fitting(event), n };
        const size = sizeOf(made);
        queue.push({ event: made, size });
        kept += size;
      }
      if (kept > KEPT_CHARS) {
        queue = [];
        kept = 0;
        lost = true;
      }
      soon();
    } catch { /* the chat goes on */ }
  }

  start().catch((e) => stop("refused", e.message));

  return {
    get id() { return id; },
    get url() { return id ? `${base.replace(/\/+$/, "")}/code/${id}` : ""; },
    get state() { return state || "opening"; },
    send,
    info(changes) {
      changed = { ...changed, ...changes };
      Object.assign(about, changes);
      soon();
    },
    async close() {
      if (over.signal.aborted) return;
      const last = id;
      stop("closed", "closed");
      if (last) await drop(last);
    },
  };
}
