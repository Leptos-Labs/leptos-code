/* The few helpers that the rules of the Leptos CLI take from the rest of it (cli/answer.js, files.js, code-search.js,
   server/harness.js). The rules themselves are its files, changed as little as can be: fix them there first. What differs is code-paths.js, and
   that commands here can have an rg that the computer doesn't. */
import { existsSync, readlinkSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, dirname, isAbsolute, join, resolve } from "node:path";

export const ends = (text, max) => (text.length <= max ? text
  : `${text.slice(0, Math.ceil(max * 0.65))}\n…(${text.length - max} of ${text.length} characters left out here)…\n${text.slice(-Math.floor(max * 0.35))}`);

const OSC = /(?:\x1b\]|\x9d)[^\x07\x1b\x9c\n]*(?:\x07|\x1b\\|\x9c)/;
const OTHER_STRING = /(?:\x1b[PX^_]|[\x90\x98\x9e\x9f])[^\x1b\x9c\n]*(?:\x1b\\|\x9c)/;
const CSI = /(?:\x1b\[|\x9b)[0-?]*[ -/]*[@-~]/;
const SHORT = /\x1b[ -/]*[0-~]/;
const SEQUENCES = new RegExp([OSC, OTHER_STRING, CSI, SHORT].map(({ source }) => source).join("|"), "g");
const CONTROLS = /[\0-\x08\x0b-\x1f\x7f-\x9f]/g;
const clean = (text) => String(text).replace(SEQUENCES, "").replace(CONTROLS, "");

// What could make a line read as something else than it is.
const HIDDEN = /(?!\ufe0f)[\p{Default_Ignorable_Code_Point}\p{Bidi_Control}\u2028\u2029]/gu;
const escaped = (c) => {
  const code = c.codePointAt(0).toString(16).padStart(4, "0");
  return code.length > 4 ? `\\u{${code}}` : `\\u${code}`;
};
export const plain = (text) => clean(text).replace(HIDDEN, escaped);

export const isWindows = process.platform === "win32";
const HOME = isWindows ? /^~(?=[\\/]|$)/ : /^~(?=\/|$)/;
// A path as it was typed → one for the disk. On Windows OpenCode's tools take /c/Users for C:\Users, as Git Bash does,
// and Windows itself doesn't see the dots and spaces at the end of a name: ".env." is .env.
export function asTyped(path) {
  if (!isWindows) return path.replace(HOME, () => homedir());
  return path.replace(/^\/(?:cygdrive\/|mnt\/)?([a-z]):?(?=[\\/]|$)/i, (_, drive) => `${drive.toUpperCase()}:/`).replace(HOME, () => homedir())
    .replace(/(?<=[^\\/. ])[. ]+(?=[\\/]|$)/g, "");
}

export const hasGlob = (path) => /[*?[{]/.test(path);

export function configFile(env = process.env) {
  if (env.LEPTOS_CONFIG) return env.LEPTOS_CONFIG;
  return join(env.XDG_CONFIG_HOME || join(homedir(), ".config"), "leptos", "config");
}

const targetOfBrokenLink = (path) => resolve(dirname(path), readlinkSync(path));
export function fileBehind(path) {
  for (const follow of [isWindows ? realpathSync.native : realpathSync, targetOfBrokenLink]) {
    try { return follow(path); } catch {}
  }
  return path;
}

const xdg = (name, folder) => join(process.env[name] || join(homedir(), folder), "leptos-code");
// Leptos Code's own folders: its settings, the password of its server, its sessions, and what commands printed.
export const ownFolders = () => [xdg("XDG_CONFIG_HOME", ".config"), xdg("XDG_STATE_HOME", ".local/state"), xdg("XDG_DATA_HOME", ".local/share")];
export const printedFolders = () => ["shell", "tool-output"].map((name) => join(xdg("XDG_DATA_HOME", ".local/share"), name));

// OpenCode gives every command an rg of its own when the computer has none: then the rules have to ask that one.
let broughtRg;
export const bringRg = (file) => { broughtRg = file; };
// In full: Windows looks in the folder a program starts in first, also when that is a project with an rg.exe in it.
export const programFile = (name) => (process.env.PATH ?? "").split(delimiter).filter(isAbsolute)
  .map((folder) => join(folder, isWindows ? `${name}.exe` : name)).find((file) => existsSync(file))
  ?? (name === "rg" ? broughtRg : undefined);
