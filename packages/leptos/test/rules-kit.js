/* What the ported tests of the Leptos CLI's rules stand on: a project folder, and `plan`, which says of a call what
   its tools say (cli/code-tools.js there). Nothing is ever run here: only what would be decided. */
import { mock, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import * as os from "node:os";
import { dirname, join } from "node:path";
import { staysOld } from "../src/auto/auto-places.js";
import { commandKey } from "../src/auto/code-keys.js";
import { locate } from "../src/auto/code-paths.js";
import { bringRg } from "../src/auto/kit.js";
import { Root } from "../src/auto/root.ts";
import { resolveRipgrep } from "../../cli/script/ripgrep.ts";

// (a computer without an rg of its own has the one that Leptos Code brings along)
export const shippedRg = (await resolveRipgrep({ os: process.platform, arch: process.arch }))?.path;
bringRg(shippedRg);

// (not in the temp folder: auto mode has other rules for that one)
export const work = realpathSync.native(mkdtempSync(process.platform === "win32" ? join(os.homedir(), "leptos-code-rules-") : "/var/tmp/leptos-code-rules-"));
export const home = join(work, "home");
mkdirSync(home);
// (Bun keeps the home folder that the process began with)
mock.module("node:os", () => ({ ...os, default: os, homedir: () => home }));
// (on Windows programs find the home folder in other ways, and the pdftotext of Git crashes when those disagree)
Object.assign(process.env, { ...(process.platform !== "win32" && { HOME: home }), LEPTOS_KEY: "sk-leptos-test", LEPTOS_URL: "http://127.0.0.1:9", GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null" });
for (const name of ["XDG_CONFIG_HOME", "XDG_STATE_HOME", "XDG_DATA_HOME", "LEPTOS_CONFIG", "VIRTUAL_ENV"]) delete process.env[name];
process.on("exit", () => rmSync(work, { recursive: true, force: true }));

export function put(path, text, options) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text, options);
  return path;
}

const isFolder = (path) => {
  try { return statSync(path).isDirectory(); } catch { return false; }
};
const readKey = (place, folder) => (place.secret ? `read: ${place.real}` : `read in: ${folder ? place.real : dirname(place.real)}`);
function toolsFor(root) {
  const looks = (path, prefix) => {
    const glob = prefix ? path.split("/").findIndex((part) => /[*?[{]/.test(part)) : -1;
    const start = glob < 0 ? path : path.split("/").slice(0, glob).join("/") || (path.startsWith("/") ? "/" : ".");
    const place = locate(root, start);
    if (!place.secret && !place.outside) return { needs: "", key: "read" };
    const folder = isFolder(place.real);
    return { needs: "outside", key: (prefix && folder ? "search " : "") + readKey(place, folder) };
  };
  const PLANS = {
    run({ command, root: asRoot }) {
      const by = !asRoot && Root.becomesRoot(command);
      if (by) throw new Error(`${by} can't ask for a password here: call run again with root: true`);
      if (asRoot) return { needs: "run", key: `run as root: ${command}`, keys: [`run as root: ${command}`], everyTime: true };
      const { looks: isLook, keys, covers } = commandKey(command, root);
      return { needs: isLook ? "" : "run", key: keys.join("\n"), keys, covers };
    },
    read_file: ({ path }) => looks(path, false),
    search_files: ({ path = "." }) => looks(path, true),
    write_file({ path }) {
      const place = locate(root, path);
      const guarded = place.outside || place.secret || place.steers;
      return { needs: guarded ? "outside" : "edit", key: guarded ? `edit: ${place.real}` : "edit" };
    },
    edit_file(args) {
      const place = locate(root, args.path);
      if (!place.outside && !readFileSync(place.real, "utf8").includes(args.old_text)) throw new Error("old_text isn't in the file");
      return PLANS.write_file(args);
    },
  };
  return {
    plan(name, args) {
      try {
        if (!Object.hasOwn(PLANS, name) || (name === "run" && !args.command?.trim())) throw new Error("this call isn't right");
        return { ...PLANS[name](args), args };
      } catch (e) {
        return { needs: "", key: "", covers: "", error: e.message };
      }
    },
    async run(name, args) {
      const { real } = locate(root, args.path);
      if (name === "edit_file") staysOld(real);
      put(real, name === "edit_file" ? readFileSync(real, "utf8").replace(args.old_text, args.new_text) : args.content);
    },
    kill() {},
  };
}
export const createCodeTools = ({ root }) => toolsFor(root());

let projects = 0;
export function project(files = {}, under = work) {
  const root = join(under, `project-${++projects}`);
  mkdirSync(root, { recursive: true });
  for (const [name, text] of Object.entries(files)) put(join(root, name), text);
  return { root, tools: toolsFor(root), at: (name) => join(root, name), read: (name) => readFileSync(join(root, name), "utf8") };
}

export function check(what, passed, told = "") {
  test(what, () => {
    if (!passed) throw new Error(typeof told === "string" ? told : JSON.stringify(told));
  });
}
export const same = (what, got, wanted) => check(what, JSON.stringify(got) === JSON.stringify(wanted), `got ${JSON.stringify(got)}\n     not ${JSON.stringify(wanted)}`);
export const has = (what, text, ...parts) => check(what, parts.every((part) => (part instanceof RegExp ? part.test(text) : text.includes(part))), text);
