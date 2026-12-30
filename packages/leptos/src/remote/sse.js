// Copied from the Leptos CLI (cli/wire.js).
export function readSse(buffer) {
  const events = [];
  let rest = String(buffer ?? "");
  for (;;) {
    const a = rest.indexOf("\n\n");
    const b = rest.indexOf("\r\n\r\n");
    let idx = a;
    let sep = 2;
    if (b !== -1 && (idx === -1 || b < idx)) {
      idx = b;
      sep = 4;
    }
    if (idx === -1) break;
    const raw = rest.slice(0, idx);
    rest = rest.slice(idx + sep);
    const data = [];
    for (const line of raw.split(/\r?\n/)) {
      if (line.startsWith("data:")) data.push(line.slice(5).replace(/^ /, ""));
    }
    if (!data.length) continue;
    const joined = data.join("\n");
    if (joined === "[DONE]") events.push({ done: true });
    else {
      try { events.push({ data: JSON.parse(joined) }); } catch { events.push({ raw: joined }); }
    }
  }
  return { events, rest };
}
