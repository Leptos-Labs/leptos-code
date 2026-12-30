import { createHash } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import { gzipSync } from "node:zlib";

function head({ name, size = 0, type = "0", mode = 0o644, link = "" }) {
  const block = Buffer.alloc(512);
  block.write(name.slice(0, 100), 0);
  block.write(`${mode.toString(8).padStart(7, "0")}\0`, 100);
  block.write(`${size.toString(8).padStart(11, "0")}\0`, 124);
  block.write("        ", 148);
  block.write(type, 156);
  block.write(link.slice(0, 100), 157);
  block.write("ustar\x0000", 257);
  block.write(`${block.reduce((sum, byte) => sum + byte, 0).toString(8).padStart(6, "0")}\0 `, 148);
  return block;
}
function record(key, value) {
  const rest = Buffer.byteLength(` ${key}=${value}\n`);
  let length = rest + String(rest).length;
  if (String(length).length !== String(rest).length) length = rest + String(length).length;
  return `${length} ${key}=${value}\n`;
}
const row = (about, body = Buffer.alloc(0)) => Buffer.concat([head({ ...about, size: about.size ?? body.length }), body, Buffer.alloc((512 - (body.length % 512)) % 512)]);

export function archiveOf(files, { commit, top = "repo-x", comment = commit, end = true } = {}) {
  const rows = comment === null ? [] : [row({ name: "pax_global_header", type: "g" }, Buffer.from(record("comment", comment)))];
  const names = Object.keys(files).sort();
  for (const name of names) {
    const file = typeof files[name] === "string" || Buffer.isBuffer(files[name]) ? { text: files[name] } : files[name];
    const full = file.raw ?? `${top}/${name}`;
    const body = Buffer.from(file.text ?? "");
    const type = file.type ?? (file.link === undefined ? "0" : "2");
    if (full.length > 99 || /[^\x20-\x7e]/.test(full) || (file.link ?? "").length > 99) rows.push(row({ name: "x", type: "x" }, Buffer.from(record("path", full) + (file.link ? record("linkpath", file.link) : ""))));
    rows.push(row({ name: full, type, mode: file.runs ? 0o755 : 0o644, link: file.link ?? "", ...(file.size && { size: file.size }) }, body));
  }
  return gzipSync(Buffer.concat([...rows, ...(end ? [Buffer.alloc(1024)] : [])]));
}

export const commitOf = (text) => createHash("sha1").update(String(text)).digest("hex");

export async function fakeGitHub(repos) {
  const asked = [];
  const server = createServer((req, res) => {
    asked.push(req.url);
    const [, name, kind, rest] = /^\/([^/]+\/[^/]+)\/(raw|archive)\/(.+)$/.exec(decodeURIComponent(req.url)) ?? [];
    const repo = repos[name];
    const refuse = (code) => void res.writeHead(code).end("no");
    if (!repo) return refuse(404);
    if (repo.answer) return repo.answer(req, res, kind);
    const ref = kind === "raw" ? rest.split("/")[0] : rest.replace(/\.tar\.gz$/, "");
    const commit = ["HEAD", ...(repo.branches ?? [])].includes(ref) ? repo.commit : ref;
    const files = repo.commits?.[commit] ?? (commit === repo.commit ? repo.files : null);
    if (!files) return refuse(404);
    if (kind === "archive") return void res.end(repo.archive ?? archiveOf(files, { commit }));
    const file = files[rest.slice(ref.length + 1)];
    return file === undefined ? refuse(404) : void res.end(file);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return { url: `http://127.0.0.1:${server.address().port}`, repos, asked, close: () => { server.closeAllConnections(); server.close(); } };
}

export const skill = (name, body = "Do it.", more = "") => `---\nname: ${name}\ndescription: about ${name}\n${more}---\n\n${body}\n`;
export const plugin = (name, more = {}) => ({ ".claude-plugin/plugin.json": JSON.stringify({ name, version: "1.0.0", description: `the ${name} plugin`, license: "MIT" }), ...more });
export const under = (folder, files) => Object.fromEntries(Object.entries(files).map(([name, text]) => [`${folder}/${name}`, text]));
export const catalog = (...plugins) => JSON.stringify({ name: "x", owner: { name: "x" }, plugins });
