/* Whose place is it? For auto mode (cli/auto.js, cli/auto-rules.js): the temp folder is anyone's, and in the home folder
   what starts with a dot belongs to programs, or is a person's own. */
import { lstatSync, statSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { delimiter, join, relative, sep } from "node:path";
import { isOfPrograms, isWithin, locate } from "./code-paths.js";
import { isWindows } from "./kit.js";

const realOf = (path) => locate("/", path).real;
export const homeFolder = () => realOf(homedir());

// (sockets and keys of programs that run now)
const OF_PROGRAMS = /^(?:\.|(?:ssh|gpg|tmux|screen|pulse|dbus|systemd|snap)[-._])/i;
export function isTemp(real) {
  if (isWithin(homeFolder(), real)) return false;
  return [...(isWindows ? [] : ["/tmp"]), tmpdir()].map(realOf).some((temp) => temp !== "/" && real !== temp && isWithin(temp, real) && !OF_PROGRAMS.test(relative(temp, real)));
}

// (a file that is written again is often a new one for the disk: these are still a person's old work)
const wereThere = new Set();
export function staysOld(real) {
  if (!isFresh(real)) wereThere.add(real);
}

// Made since Leptos was started: no old work of anybody. (some disks only know when it was last changed, so both have to be new)
export function isFresh(real, { missing = true } = {}) {
  try {
    const { birthtimeMs, mtimeMs } = lstatSync(real);
    if (wereThere.has(real)) return false;
    return Math.min(birthtimeMs, mtimeMs) >= performance.timeOrigin;
  } catch (e) {
    return missing && (e.code === "ENOENT" || e.code === "ENOTDIR");
  }
}

// Folders in the home folder that other programs obey, or where a person's own things are.
const OWN = new Set(`.config .local .cache .ssh .gnupg .aws .azure .gcloud .kube .docker .podman .password-store .mozilla .thunderbird .librewolf .var .pki .dbus .java .git .leptos .agents .claude .codex .gemini .opencode .vibe .cursor
  .vscode .vscode-server .vscode-oss .continue .aider .hermes .cargo .rustup .npm .nvm .pyenv .rbenv .asdf .volta .bun .deno .gradle .m2 .gem .nix-profile .venvs .vim .nvim .emacs.d .oh-my-zsh .oh-my-bash .zsh .bash .fonts .icons .themes .steam
  .minecraft .wine .electrum .bitcoin .ethereum .monero .purple .irssi .weechat .signal .telegram .dropbox .snap .trash .terminfo .bashrc.d .profile.d .systemd`.split(/\s+/));
const LIKE_KEYS = /key|pass|secret|token|cred|wallet|vault|histor|cookie/i;
const KEEPS_KEYS = /(?:^|[._-])(?:auth|tokens?|secrets?|passw\w*|api[_-]?keys?|cookies?|credentials?|wallets?)(?:[._-]|$)/i;
const isFolder = (path) => {
  try { return statSync(path).isDirectory(); } catch { return false; }
};
/* → "" when it isn't one that starts with a dot in the home folder, "own" when that is what other programs obey or a
   person's own, "app" when it is a folder of just one program (~/.some-tool) */
export function homePlace(real) {
  const home = homeFolder();
  if (!isWithin(home, real)) return "";
  const parts = relative(home, real).split(sep);
  const [first] = parts;
  if (!isOfPrograms(first)) return "";
  if (!first.startsWith(".")) return "own";
  if (OWN.has(first.toLowerCase()) || LIKE_KEYS.test(first) || parts.some((part) => KEEPS_KEYS.test(part)) || !isFolder(join(home, first))) return "own";
  const isStarted = (process.env.PATH ?? "").split(delimiter).some((folder) => folder && isWithin(join(home, first), realOf(folder)));
  return isStarted ? "own" : "app";
}
