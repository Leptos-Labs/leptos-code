import { readlinkSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { asTyped, configFile, fileBehind, isWindows, ownFolders, plain, printedFolders } from "./kit.js";

const CONTROL = /[\0-\x08\x0b-\x1f\x7f-\x9f]/g;
const asHex = (c) => `\\x${c.charCodeAt(0).toString(16).padStart(2, "0")}`;
// for a person to judge: what a terminal would hide or act on is written out
export const shown = (text) => plain(String(text).replace(CONTROL, asHex));

const MOST_LINKS = 40;
// (native also gives the long name of what Windows calls PASSWO~1.TXT)
const realPath = isWindows ? realpathSync.native : realpathSync;
function targetOf(path, links = 0) {
  try { return realPath(path); } catch {}
  const folder = dirname(path);
  if (folder === path) return path;
  let link;
  try { link = readlinkSync(path); } catch {}
  if (link === undefined) return join(targetOf(folder, links), basename(path));
  if (links === MOST_LINKS) throw new Error(`${path} is a link that goes round in circles`);
  return targetOf(resolve(targetOf(folder, links), link), links + 1);
}

export function isWithin(folder, path) {
  const way = relative(folder, path);
  return way !== ".." && !way.startsWith(`..${sep}`) && !isAbsolute(way);
}

const SECRET_FILE = /^(?:\.env(?:rc|[._-].*)?|.+\.(?:pem|key|p12|pfx|kdbx|jks|keystore)|id_[^.]*|id_(?:rsa|dsa|ecdsa|ed25519|xmss).*|[._]netrc|credentials.*|\.[\w.-]*(?:key|pass(?:wd|word|phrase)?|secret|token)s?|\.git-credentials|\.npmrc|\.pypirc|\.pgpass|\.htpasswd)$/i;
const NOT_SECRET = /^\.env\.(?:example|sample|template|dist|defaults)$|\.pub$/i;
const SECRET_FOLDERS = [".ssh", ".gnupg", ".aws", ".kube", ".docker", ".password-store", ".config/gh", ".config/gcloud",
  ...(isWindows ? ["GitHub CLI", "gcloud", "gnupg", "Microsoft/Credentials", "Microsoft/Protect"].flatMap((name) => [`AppData/Roaming/${name}`, `AppData/Local/${name}`]) : [])];

const homes = () => [...new Set([homedir(), fileBehind(homedir())])];
const secretFolders = () => homes().flatMap((home) => SECRET_FOLDERS.map((folder) => join(home, folder)));
function leptosFolders() {
  const own = dirname(configFile());
  return [...homes().map((home) => join(home, ".config/leptos")), ...(basename(own) === "leptos" ? [own, fileBehind(own)] : [])];
}
const isSkillIn = (folder, path) => isWithin(join(folder, "skills"), path);
// (Leptos Code: what decides what goes without a question isn't for the model to look in or to change)
const withReal = (folders) => folders.flatMap((folder) => [folder, fileBehind(folder)]);
export const isPrinted = (path) => withReal(printedFolders()).some((folder) => path !== folder && isWithin(folder, path));
const isOwn = (path) => withReal(ownFolders()).some((folder) => isWithin(folder, path)) && !isPrinted(path);
export function isSecret(path) {
  const name = basename(path);
  return (SECRET_FILE.test(name) && !NOT_SECRET.test(name)) || relative(configFile(), path) === "" || secretFolders().some((folder) => isWithin(folder, path))
    || leptosFolders().some((folder) => isWithin(folder, path) && !isSkillIn(folder, path)) || isOwn(path);
}

// What other programs run or obey: git's own files, and the dotfiles of the home folder. And what Leptos Code obeys itself:
// a project's .opencode can hold plugins, which run.
export const isOfPrograms = (firstInHome) => firstInHome.startsWith(".") || (isWindows && /^(?:AppData|NTUSER\..*)$/i.test(firstInHome));
const OBEYED = /^(?:\.git|\.opencode|opencode\.jsonc?)$/i;
function steersOthers(path, root) {
  if (path.split(sep).some((part) => OBEYED.test(part))) return true;
  return homes().some((home) => {
    const [first] = relative(home, path).split(sep);
    return isWithin(home, path) && isOfPrograms(first) && !(root !== home && isWithin(join(home, first), root));
  });
}

export const tilde = (path) => {
  const home = homedir();
  return path !== home && isWithin(home, path) ? `~${sep}${relative(home, path)}` : path;
};

// path: as the model gave it. full: without following links. real: what would be read or written.
export function locate(root, path) {
  if (path.includes("\0")) throw new Error("a path can't have a NUL character in it");
  const base = targetOf(resolve(root));
  const full = resolve(base, asTyped(path));
  // (only looking at a path on another computer already sends that computer the user's sign-in)
  if (isWindows && full.startsWith("\\\\") && !isWithin(base, full)) throw new Error("a path on another computer can't be used here: copy it into the project first");
  // (.env::$DATA is .env under another name)
  if (isWindows && full.slice(2).includes(":")) throw new Error("a path on Windows has a : only after the drive");
  const real = targetOf(full);
  const outside = !isWithin(base, real);
  const name = outside ? tilde(real) : relative(base, real) || ".";
  const asked = isWithin(base, full) ? relative(base, full) || "." : tilde(full);
  return {
    base, full, real, outside, name,
    label: shown(asked === name ? name : `${asked} → ${outside ? real : name}`),
    secret: isSecret(real) || isSecret(full),
    steers: steersOthers(real, base),
  };
}
