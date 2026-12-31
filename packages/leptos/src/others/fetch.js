import { createHash } from "node:crypto";
import { chmodSync, lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync, realpathSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import http from "node:http";
import https from "node:https";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, posix, resolve } from "node:path";
import { createGunzip } from "node:zlib";
import { sizeText, statOf } from "./files.js";
import { isWithin, shown, tilde } from "./files.js";
import { asTyped, isWindows } from "../auto/kit.js";

const CATALOGS = [
  { name: "anthropic", also: ["claude-plugins-official"], site: "github.com", repo: "anthropics/claude-plugins-official" },
  { name: "cursor", also: ["cursor-plugins"], site: "github.com", repo: "cursor/plugins" },
];
const CATALOG_FILES = [".claude-plugin/marketplace.json", ".cursor-plugin/marketplace.json"];
const SITES = {
  "github.com": { archive: (ref) => `archive/${ref}.tar.gz`, file: (ref, path) => `raw/${ref}/${path}`, folder: /^\/tree\/([^/]+)\/?(.*)$/ },
  "gitlab.com": { archive: (ref) => `-/archive/${ref}/plugin.tar.gz`, file: (ref, path) => `-/raw/${ref}/${path}`, folder: /^\/-\/tree\/([^/]+)\/?(.*)$/ },
  "codeberg.org": { archive: (ref) => `archive/${ref}.tar.gz`, file: (ref, path) => `raw/${ref}/${path}`, folder: /^\/src\/(?:branch|tag|commit)\/([^/]+)\/?(.*)$/ },
};
const FROM_WHERE = "GitHub, GitLab, Codeberg or a folder on this computer";
const REFUSED = {
  command: "a command would have to run on your computer to get it, and Leptos Code runs nothing to add a plugin",
  npm: `it comes from npm, and Leptos Code gets plugins only from ${FROM_WHERE}`,
  archive: `it comes as a zip file, and Leptos Code gets plugins only from ${FROM_WHERE}`,
};

const COMMIT = /^[0-9a-f]{40}$/;
const REF = /^\w[\w.+@-]*(?:\/\w[\w.+@-]*)*$/;
const NAME = /^[a-z0-9][\w.-]*$/i;
const MOST_FILES = 20_000;
const MOST_BYTES = 256e6;
const BIGGEST_FILE = 50e6;
const MOST_UNPACKED = 4e9;
const BIGGEST_CATALOG = 10e6;
const SILENCE_MS = 30_000;
const MOST_REDIRECTS = 5;

const siteBase = (site) => (site === "github.com" && process.env.LEPTOS_TEST_GITHUB) || `https://${site}`;
export const whereIs = ({ folder, site, repo, path, ref, commit }) => (folder ? tilde(folder) : `${site}/${repo}${path ? `, folder ${path}` : ""}${ref && !commit ? `, branch or tag ${ref}` : ""}`);

export function pathInside(path) {
  const parts = String(path).split("/").filter((part) => part && part !== ".");
  if (/[\\\p{Cc}]/u.test(path) || isAbsolute(path) || parts.includes("..")) throw new Error(`the path ${shown(path)} leaves its folder`);
  return parts.join("/");
}

function refFrom(ref) {
  if (typeof ref !== "string" || (ref && (!REF.test(ref) || ref.includes("..") || ref.length > 200))) throw new Error(`${shown(JSON.stringify(ref) ?? "").slice(0, 80)} can't be a branch or tag`);
  return ref;
}

function repoAt(site, path, ref = "") {
  const { folder } = SITES[site];
  const [, repo, rest = ""] = (site === "gitlab.com" ? /^\/((?:[\w.-]+\/)+?[\w.-]+?)(?:\.git)?(\/-\/.*)?\/?$/ : /^\/([\w.-]+\/[\w.-]+?)(?:\.git)?(\/.*)?$/).exec(path) ?? [];
  if (!repo || repo.split("/").some((part) => /^\.+$/.test(part))) throw new Error(`that address has no repository in it`);
  const [, named, inside = ""] = folder.exec(decodeURIComponent(rest)) ?? [];
  if (rest.replace(/\/$/, "") && !named) throw new Error("that address isn't a repository, or a folder in a repository");
  return { site, repo, path: pathInside(inside), ref: refFrom(ref || named || ""), commit: "" };
}

function placeAt(address) {
  const [, ssh, path] = /^(?:ssh:\/\/)?git@([^:/]+)[:/](.+)$/.exec(address) ?? [];
  const url = new URL(ssh ? `https://${ssh}/${path}` : address);
  const site = url.hostname.replace(/^www\./, "");
  if (!SITES[site]) throw new Error(`Leptos Code gets plugins from ${FROM_WHERE}, not from ${shown(url.hostname || address)}. Download it yourself and add its folder`);
  return repoAt(site, url.pathname, decodeURIComponent(url.hash.slice(1)));
}

const isAddress = (text) => /^[a-z][a-z\d+.-]*:\/\//i.test(text) || /^git@[^:/]+:/.test(text);
const FOLDER = isWindows ? /^(?:~|\.{1,2}|[a-z]:)?(?:[\\/]|$)/i : /^(?:~|\.{1,2})?(?:\/|$)/;
const isFolder = (text) => FOLDER.test(text);

export function readTyped(text, root = process.cwd()) {
  const typed = text.trim();
  if (!typed) throw new Error("name a plugin to add");
  if (isFolder(typed)) return { place: { folder: resolve(root, asTyped(typed)) } };
  if (isAddress(typed)) return { place: placeAt(typed) };
  const [, name, , catalog = ""] = /^([\w.-]+)(@(.+))?$/.exec(typed) ?? [];
  if (name && NAME.test(name)) return { name, catalog };
  const [, repo, inside = "", ref = ""] = /^([\w-][\w.-]*\/[\w.-]+?)(?:\.git)?(\/[^#]*)?(?:#(.+))?$/.exec(typed) ?? [];
  if (!repo) throw new Error(`"${shown(typed)}" isn't a name, owner/repo, an address or a folder`);
  return { place: { ...repoAt("github.com", `/${repo}`, ref), path: pathInside(inside.replace(/^\/+/, "")) } };
}

function placeOfEntry({ source }, home) {
  if (typeof source === "string") {
    const inside = pathInside(source);
    const root = home.pluginRoot && !source.startsWith(".") && !source.includes("/") ? `${pathInside(home.pluginRoot)}/` : "";
    return { ...home.place, path: `${root}${inside}` };
  }
  const { source: kind, url, repo, path = "", ref = "", sha = "" } = Object(source);
  if (!["github", "url", "git-subdir"].includes(kind)) throw new Error(Object.hasOwn(REFUSED, kind) ? REFUSED[kind] : `it comes in a way Leptos doesn't know (${typeof kind === "string" ? shown(kind).slice(0, 40) : "it names none"})`);
  if (sha && !(typeof sha === "string" && COMMIT.test(sha))) throw new Error("its catalog names a commit that isn't one");
  const address = String(kind === "github" ? repo : url);
  const place = isAddress(address) ? placeAt(address) : readTyped(address).place;
  if (!place?.repo) throw new Error("its catalog names no repository");
  return { ...place, path: pathInside(path), ref: refFrom(ref), commit: sha };
}

function get(address, signal, redirects = 0) {
  const url = new URL(address);
  const agent = new https.Agent({ proxyEnv: process.env });
  const isTest = Boolean(process.env.LEPTOS_TEST_GITHUB) && url.protocol === "http:";
  if (url.protocol !== "https:" && !isTest) throw new Error(`${url.hostname} redirects to an address that isn't https`);
  return new Promise((done, failed) => {
    let arrived;
    const request = (isTest ? http : https).get(url, { signal, ...(!isTest && { agent }), headers: { "User-Agent": "leptos", Accept: "*/*" } }, (response) => {
      const { statusCode, headers: { location } } = response;
      if (statusCode === 200) return done(arrived = response);
      response.destroy();
      if (location && statusCode >= 300 && statusCode < 400) {
        if (redirects === MOST_REDIRECTS) return failed(new Error(`${url.hostname} redirects too many times`));
        return Promise.resolve().then(() => get(new URL(location, url), signal, redirects + 1)).then(done, failed);
      }
      return failed(Object.assign(new Error(statusCode === 429 || statusCode === 403 ? `${url.hostname} refuses more requests for now. Try again later` : `${url.hostname} answered ${statusCode}`), { status: statusCode }));
    });
    request.setTimeout(SILENCE_MS, () => (arrived ?? request).destroy(new Error(`${url.hostname} stopped responding`)));
    request.on("error", (e) => failed(["ENOTFOUND", "EAI_AGAIN", "ECONNREFUSED", "ENETUNREACH"].includes(e.code) ? new Error(`can't reach ${url.hostname}`) : e));
  });
}

const cutOff = (e) => (/^Z_|^ERR_STREAM|^ECONN/.test(e.code ?? "") ? new Error("the download was cut off or damaged") : e);
const addressOf = ({ site, repo }, rest) => `${siteBase(site)}/${repo}/${rest}`;
const refOf = ({ commit, ref }) => (commit || ref || "HEAD").split("/").map(encodeURIComponent).join("/");

async function catalogIn(place, signal) {
  const read = async (path) => {
    let response;
    try { response = await get(addressOf(place, SITES[place.site].file(refOf(place), path)), signal); } catch (e) {
      if (e.status === 404) return null;
      throw e;
    }
    const parts = [];
    let size = 0;
    try {
      for await (const part of response) {
        size += part.length;
        if (size > BIGGEST_CATALOG) throw new Error(`the catalog of ${place.repo} is too big`);
        parts.push(part);
      }
    } catch (e) { throw cutOff(e); }
    return entriesOf(Buffer.concat(parts).toString(), place);
  };
  const [first, second] = await Promise.all(CATALOG_FILES.map(read));
  if (!first && !second) return null;
  const all = new Map();
  for (const one of [...(first ?? []), ...(second ?? [])]) if (!all.has(one.name.toLowerCase())) all.set(one.name.toLowerCase(), one);
  return [...all.values()];
}

function entriesOf(text, place) {
  let data;
  try { data = Object(JSON.parse(text.replace(/^\ufeff/, ""))); } catch { throw new Error(`the catalog of ${place.repo ?? tilde(place.folder)} isn't valid JSON`); }
  const pluginRoot = typeof data.metadata?.pluginRoot === "string" ? data.metadata.pluginRoot : "";
  return (Array.isArray(data.plugins) ? data.plugins : []).filter((entry) => typeof entry?.name === "string" && NAME.test(entry.name))
    .map((entry) => ({ name: entry.name, about: typeof entry.description === "string" ? entry.description : "", entry, home: { place, pluginRoot } }));
}

const knownCatalog = (name) => CATALOGS.find((one) => [one.name, ...one.also].includes(name.toLowerCase()));
const placeOfCatalog = ({ site, repo }) => ({ site, repo, path: "", ref: "", commit: "" });

export async function knownPlugins(signal) {
  const wrong = [];
  const lists = await Promise.all(CATALOGS.map(async (catalog) => {
    try { return (await catalogIn(placeOfCatalog(catalog), signal) ?? []).map((one) => ({ ...one, catalog: catalog.name })); } catch (e) {
      wrong.push(e.message);
      return [];
    }
  }));
  return { plugins: lists.flat(), wrong: [...new Set(wrong)] };
}

const fromEntry = ({ name, entry, home }, catalog) => {
  const place = (() => { try { return placeOfEntry(entry, home); } catch (e) { throw new Error(`${name} can't be added: ${e.message}`); } })();
  return { asked: `${name}@${catalog}`, called: name, catalog, place, entry };
};
const someOf = (names, most = 12) => names.slice(0, most).join(", ") + (names.length > most ? ` and ${names.length - most} more` : "");

async function byName({ name, catalog }, signal) {
  const same = (one) => one.name.toLowerCase() === name.toLowerCase();
  if (catalog && !knownCatalog(catalog)) {
    const { place } = readTyped(catalog);
    if (!place?.repo) throw new Error(`there is no catalog ${shown(catalog)}: ${CATALOGS.map((one) => one.name).join(", ")}, or the owner/repo of another`);
    const own = await catalogIn(place, signal);
    const found = own?.find(same);
    if (!found) throw new Error(own ? `${shown(catalog)} has no ${name}. It has ${someOf(own.map((one) => one.name))}` : `${shown(catalog)} has no catalog of plugins, or isn't public`);
    return fromEntry(found, catalog);
  }
  const { plugins, wrong } = await knownPlugins(signal);
  const within = catalog ? plugins.filter((one) => one.catalog === knownCatalog(catalog).name) : plugins;
  const found = within.filter(same);
  if (found.length > 1) throw new Error(`there are ${found.length} plugins called ${name}: ${found.map((one) => `${one.name}@${one.catalog}`).join(" and ")}. Add one of those`);
  if (found.length) return fromEntry(found[0], found[0].catalog);
  if (wrong.length) throw new Error(wrong.join("; "));
  const near = within.filter((one) => one.name.toLowerCase().includes(name.toLowerCase())).map((one) => one.name);
  throw new Error(`no plugin called ${name}${near.length ? `. There is ${someOf(near)}` : ""}. To add one from GitHub, type owner/repo. To add a folder, type ./folder`);
}

export async function findPlugin(typed, { root, signal }) {
  const { name, catalog, place } = readTyped(typed, root);
  if (name) return byName({ name, catalog }, signal);
  if (place.folder) return { asked: place.folder, called: basename(place.folder), catalog: "", place, entry: {} };
  const asked = `${place.site === "github.com" ? "" : `https://${place.site}/`}${place.repo}${place.path && `/${place.path}`}${place.ref && `#${place.ref}`}`;
  const itself = { asked: place.site !== "github.com" && place.path ? typed.trim() : asked, called: (place.path || place.repo).split("/").at(-1), catalog: "", place, entry: {} };
  if (place.path) return itself;
  const own = await catalogIn(place, signal);
  if (!own?.length) return itself;
  if (own.length > 1) throw new Error(`${place.repo} has ${own.length} plugins: ${someOf(own.map((one) => one.name))}. Add one as ${own[0].name}@${asked}`);
  return { ...fromEntry(own[0], asked), asked };
}

function writerInto(into) {
  const links = [];
  const left = [];
  const leaveOut = (at) => { left.push(shown(at).slice(0, 200)); };
  const rows = [];
  let bytes = 0;
  let files = 0;
  const counted = () => { if (++files > MOST_FILES) throw new Error(`it has more than ${MOST_FILES} files`); };
  const pathOf = (at) => {
    counted();
    if (at.length > 1000 || at.split("/").some((part) => !part || part === "." || part === ".." || Buffer.byteLength(part) > 255) || /[\\\p{Cc}]/u.test(at)) throw new Error(`it has a file with a name that isn't allowed: ${shown(at).slice(0, 200)}`);
    // (x.md:y would be a hidden part of x.md, and "x." is x)
    if (isWindows && at.split("/").some((part) => /[<>:"|?*]|[. ]$/.test(part))) throw new Error(`it has a file with a name that Windows can't have: ${shown(at).slice(0, 200)}`);
    const path = join(into, at);
    try { mkdirSync(dirname(path), { recursive: true }); } catch (e) {
      throw ["EEXIST", "ENOTDIR"].includes(e.code) ? twice(at) : e;
    }
    return path;
  };
  const twice = (at) => new Error(`it has two files with the name ${shown(at).slice(0, 200)}`);
  return {
    other(at) {
      counted();
      leaveOut(at);
    },
    room(size, at) {
      if (size > BIGGEST_FILE) throw new Error(`${shown(at).slice(0, 200)} is ${sizeText(size)}, and ${sizeText(BIGGEST_FILE)} is the most for one file`);
      bytes += size;
      if (bytes > MOST_BYTES) throw new Error(`it is bigger than ${sizeText(MOST_BYTES)}`);
    },
    file(at, body, runs) {
      const path = pathOf(at);
      try { writeFileSync(path, body, { flag: "wx" }); } catch (e) { throw ["EEXIST", "EISDIR"].includes(e.code) ? twice(at) : e; }
      chmodSync(path, runs ? 0o755 : 0o644);
      rows.push(`${runs ? "x" : "f"} ${at} ${createHash("sha256").update(body).digest("hex")}`);
    },
    queueLink(at, target) {
      const path = pathOf(at);
      if (!target || target.length > 1000 || target.includes("\0")) leaveOut(at);
      else links.push({ at, target, path });
    },
    finish() {
      // (native: before Node.js 26 the one in JavaScript follows "link/.." by its text, and the system doesn't)
      const inside = realpathSync.native(into);
      const isOut = ({ at, target }) => isAbsolute(target) || posix.normalize(posix.join(posix.dirname(at), target)).split("/")[0] === "..";
      const made = links.filter((one) => {
        if (isOut(one)) return void leaveOut(one.at);
        try { symlinkSync(one.target, one.path); } catch (e) {
          // (Windows lets only an administrator or a developer make one)
          if (isWindows && e.code === "EPERM") return void leaveOut(one.at);
          throw e.code === "EEXIST" ? twice(one.at) : e;
        }
        return true;
      });
      const leavesIt = ({ path }) => { try { return !isWithin(inside, realpathSync.native(path)); } catch { return true; } };
      const bad = made.filter(leavesIt);
      for (const { at, path } of bad) {
        unlinkSync(path);
        leaveOut(at);
      }
      for (const one of made) if (!bad.includes(one)) rows.push(`l ${one.at} ${one.target}`);
      return { files: rows.length, bytes, left, digest: createHash("sha256").update(rows.sort().join("\n")).digest("hex") };
    },
  };
}

function reader(stream) {
  const parts = stream[Symbol.asyncIterator]();
  let rest = Buffer.alloc(0);
  let total = 0;
  const more = async () => {
    const { value, done } = await parts.next();
    if (done) return false;
    total += value.length;
    if (total > MOST_UNPACKED) throw new Error("its repository is too big");
    rest = rest.length ? Buffer.concat([rest, value]) : value;
    return true;
  };
  return {
    async take(size) {
      const got = [];
      let missing = size;
      while (missing) {
        if (!rest.length && !(await more())) throw new Error("the download was cut off");
        const part = rest.subarray(0, missing);
        got.push(part);
        rest = rest.subarray(part.length);
        missing -= part.length;
      }
      return Buffer.concat(got, size);
    },
    async skip(size) {
      let missing = size;
      while (missing) {
        if (!rest.length && !(await more())) throw new Error("the download was cut off");
        const part = Math.min(missing, rest.length);
        rest = rest.subarray(part);
        missing -= part;
      }
    },
  };
}

// The records of a pax header: "<length> <key>=<value>\n"
const PAX = ["path", "linkpath", "size", "comment"];
function paxOf(body) {
  const fields = {};
  for (let at = 0; at < body.length;) {
    const space = body.indexOf(32, at);
    const length = Number(body.subarray(at, space).toString());
    if (space < 0 || !Number.isInteger(length) || length <= space - at) throw new Error("the archive is damaged");
    const [, key, value] = /^([^=]*)=([^]*)$/.exec(body.subarray(space + 1, at + length - 1).toString()) ?? [];
    if (PAX.includes(key)) fields[key] = value;
    at += length;
  }
  return fields;
}

const padded = (size) => Math.ceil(size / 512) * 512;
async function* entriesIn(stream) {
  const { take, skip } = reader(stream);
  let common = {};
  let own = {};
  for (;;) {
    const head = await take(512);
    if (head.every((byte) => !byte)) return;
    const text = (from, length) => head.subarray(from, from + length).toString().replace(/\0[^]*$/, "");
    const type = text(156, 1) || "0";
    const size = Number(own.size ?? Number.parseInt(text(124, 12).trim() || "0", 8));
    if (!Number.isSafeInteger(size) || size < 0) throw new Error("the archive is damaged");
    if (type === "g" || type === "x") {
      if (size > 1e5) throw new Error("the archive is damaged");
      const fields = paxOf((await take(padded(size))).subarray(0, size));
      if (type === "g") common = { ...common, ...fields };
      else own = fields;
      continue;
    }
    if (type === "L" || type === "K") throw new Error("Leptos can't read this kind of archive");
    let isRead = false;
    yield {
      type, size, commit: common.comment ?? "", runs: Boolean(Number.parseInt(text(100, 8), 8) & 0o100),
      name: own.path ?? [text(345, 155), text(0, 100)].filter(Boolean).join("/"), target: own.linkpath ?? text(157, 100),
      async body() {
        isRead = true;
        return (await take(padded(size))).subarray(0, size);
      },
    };
    if (!isRead) await skip(padded(size));
    own = {};
  }
}

async function fromArchive(place, into, signal) {
  let response;
  try { response = await get(addressOf(place, SITES[place.site].archive(refOf(place))), signal); } catch (e) {
    if (e.status !== 404) throw e;
    throw new Error(`${place.site}/${place.repo}${place.commit || place.ref ? ` at ${place.commit.slice(0, 12) || place.ref}` : ""} isn't there, or isn't public`);
  }
  const unpacked = response.pipe(createGunzip());
  response.on("error", (e) => unpacked.destroy(e));
  const writer = writerInto(into);
  const wanted = place.path ? `${place.path}/` : "";
  let commit = "";
  let isInside = false;
  try {
    for await (const entry of entriesIn(unpacked)) {
      commit = entry.commit;
      if (!COMMIT.test(commit) || (place.commit && commit !== place.commit)) throw new Error(place.commit ? "the site sent a different commit than the catalog names" : `${place.site} doesn't say which commit it is`);
      const name = entry.name.slice(entry.name.indexOf("/") + 1);
      if (!entry.name.includes("/") || !name.startsWith(wanted)) {
        // (a folder is in one piece in the archive: the rest needn't be downloaded)
        if (isInside) break;
        continue;
      }
      isInside = true;
      const at = name.slice(wanted.length);
      if (!at || entry.type === "5") continue;
      if (entry.type === "2") writer.queueLink(at, entry.target);
      else if (entry.type === "0") {
        writer.room(entry.size, at);
        writer.file(at, await entry.body(), entry.runs);
      } else writer.other(at);
    }
  } catch (e) {
    throw cutOff(e);
  } finally {
    unpacked.destroy();
    response.destroy();
  }
  const told = writer.finish();
  if (!told.files) throw new Error(`there is no folder ${place.path || "with files"} in ${place.site}/${place.repo}`);
  return { ...told, commit };
}

function fromFolder({ folder }, into) {
  if (!statOf(folder)?.isDirectory()) throw new Error(`there is no folder ${tilde(folder)}`);
  if (isWithin(realpathSync.native(folder), realpathSync.native(homedir()))) throw new Error("that is your home folder, or one above it");
  const writer = writerInto(into);
  const walk = (inside) => {
    for (const name of readdirSync(join(folder, inside)).sort()) {
      if (name === ".git") continue;
      const at = inside ? `${inside}/${name}` : name;
      const path = join(folder, at);
      const stat = lstatSync(path);
      if (stat.isDirectory()) walk(at);
      else if (stat.isSymbolicLink()) writer.queueLink(at, readlinkSync(path));
      else if (stat.isFile()) {
        writer.room(stat.size, at);
        writer.file(at, readFileSync(path), Boolean(stat.mode & 0o100));
      } else writer.other(at);
    }
  };
  walk("");
  const told = writer.finish();
  if (!told.files) throw new Error(`there is nothing in ${tilde(folder)}`);
  return { ...told, commit: "" };
}

export const unpack = (place, into, signal) => (place.folder ? fromFolder(place, into) : fromArchive(place, into, signal));
