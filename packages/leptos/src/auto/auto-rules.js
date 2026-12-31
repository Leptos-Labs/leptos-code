/* What a shell command could harm, by rules alone (for auto mode, cli/auto.js). A reason: the user has to see it.
   No reason isn't a promise: what isn't known to be tame still goes to a check. */
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, normalize, relative, sep } from "node:path";
import { isDivider, isTextOnly, mayTell, onlyShows, onlyTells, showsEnvironment } from "./auto-looks.js";
import { homeFolder, homePlace, isFresh, isTemp, staysOld } from "./auto-places.js";
import { readLine, withoutBraces } from "./auto-shell.js";
import { isSecret, isWithin, locate } from "./code-paths.js";
import { programFile } from "./kit.js";

const UNKNOWN = "\0";
const MOST_NESTED = 8;
const LONGEST = 40_000;
const MOST_WORDS = 3000;
const MOST_LOOKED_AT = 3000;
const MOST_WALKED = 100_000;
const NAMING_MS = 3000;
const set = (names) => new Set(names.trim().split(/\s+/));

const ALWAYS = new Map(Object.entries({
  "asks for more rights": "sudo sudoedit su doas pkexec run0 runuser gosu visudo setpriv please",
  "can wipe or change a disk": "dd mkfs mke2fs mkswap mount umount fdisk sfdisk cfdisk gdisk sgdisk parted wipefs losetup cryptsetup blkdiscard lvremove vgremove diskutil hdiutil",
  "changes the computer": "shutdown reboot poweroff halt init telinit systemctl service rc-service loginctl hostnamectl timedatectl localectl launchctl crontab at batch systemd-run sysctl modprobe insmod rmmod swapon swapoff ifconfig iptables ip6tables nft ufw firewall-cmd nmcli useradd usermod userdel adduser deluser groupadd passwd chpasswd chsh chfn chown chgrp chroot nsenter unshare setcap setfacl chattr update-grub efibootmgr gsettings dconf defaults kwriteconfig5 kwriteconfig6 kwriteconfig enable hash osascript powershell pwsh cmd wsl",
  "installs for the whole computer": "apt apt-get aptitude dnf yum rpm dpkg pacman yay paru zypper apk brew port snap flatpak nix-env emerge xbps-install choco winget scoop pipx rustup rpm-ostree",
  "stops programs": "kill pkill killall killall5 xkill skill snice taskkill kill-port fkill",
  "reaches another computer": "ssh scp sftp mosh autossh ssh-copy-id sshpass nc ncat netcat socat telnet ftp tftp lftp rclone ngrok cloudflared tailscale localtunnel lt mail mailx sendmail mutt msmtp swaks http https httpie xh open xdg-open gio",
  "works with containers": "docker docker-compose podman podman-compose nerdctl buildah skopeo lxc incus virsh vagrant",
  "changes something online": "gh glab hub kubectl helm terraform tofu pulumi ansible ansible-playbook aws gcloud gsutil az heroku vercel now netlify fly flyctl wrangler firebase supabase railway doctl s3cmd eb gh-pages surge semantic-release release-it np twine stripe",
  "touches passwords or keys": "gpg gpg2 pass op bw secret-tool security keyring ssh-keygen ssh-add keytool certutil",
  "shows the environment": "printenv",
  "runs a text as a command": "eval",
  "can throw data away": "dropdb dropuser",
  "can start programs": "ed ex red",
  "starts Leptos": "leptos",
  "starts another agent": "claude codex opencode aider gemini cursor-agent goose amp droid grok",
}).flatMap(([why, names]) => names.split(" ").map((name) => [name, why])));

// They do nothing with other programs, or their rule below knows when they do.
const PLAIN = set(`: [ [[ echo print printf cat bat head tail ls eza tree wc uniq cut tr cmp comm paste join nl tac rev fold fmt column jq test true false sleep seq pwd which type whereis whoami
  id uname basename dirname realpath readlink stat file du df less more strings xxd od hexdump md5sum sha1sum sha256sum sha512sum shasum cksum base64 cal top pgrep pidof lsof ss netstat free uptime man help yes ping dig host nslookup
  read wait jobs return exit break continue shift unset let for case esac select umask ulimit getopts tput clear stty tidy xmllint less
  tsc eslint prettier jest vitest mocha pytest ruff mypy black flake8 isort pylint biome vite webpack rollup esbuild next astro playwright ctest ninja gcc g++ clang clang++ cc c++ ld ar rustc rustfmt javac java gofmt swiftc`);
const WRAPPERS = set(`env xargs parallel time nohup command builtin exec nice ionice timeout gtimeout stdbuf setsid watch strace ltrace flock script unbuffer busybox toybox caffeinate chrt taskset prlimit setarch linux32 linux64
  dbus-run-session xvfb-run cross-env cross-env-shell dotenv npx pnpx bunx uvx valgrind noglob nocorrect coproc function entr bundle poetry pipenv rye pdm hatch concurrently nodemon hyperfine tmux screen`);
const FEEDS = set("xargs parallel");
// (options after which the next word is the program, not a value)
const NO_VALUE = /^(?:-[0rtpioq]+|-[nPLs]\d+|-[IJ]\S+|-o[L\d]|-e[L\d]|-y|-|--|--(?:null|no-run-if-empty|yes|no|no-install|quiet|foreground|preserve-status|parents|[\w-]+=.*))$/;
const SHELLS = set("sh bash zsh dash ksh mksh ash fish csh tcsh rbash");
const INTERPRETERS = /^(?:python|pypy|ipython|perl|ruby|irb|php|lua|luajit|node|nodejs|deno|tsx|ts-node|Rscript|tclsh|expect|julia|groovy)[\d.]*$/i;
const KEYWORDS = set("! { } then do done else elif fi if while until esac");
// Ordinary words too: as an argument of a program nobody knows they mean nothing.
const COMMON = set("at batch init open service mail pass op ed ex red set source . env export install http https now port host security defaults hub np print clear start patch make time test type file find sort date trap go script function command exec declare local hash enable security amp please goose fly");
const SENDS = /^(?:un)?publish|^(?:deploy|push|upload|login|logout|signin|signout|adduser)$/i;
const SENDS_PART = /^(?:(?:un)?publish|deploy|push|upload|ship)$/i;
const SECRET_NAME = /(?:^|_)(?:API_?)?KEY(?:$|S$|_)|TOKEN|SECRET|PASSW|PASSPHRASE|CREDENTIAL|^AUTH|_AUTH/i;
const OBEYED = /^(?:LD_|DYLD_|GIT_(?!PAGER$|EDITOR$|TERMINAL_PROMPT$|AUTHOR_|COMMITTER_|OPTIONAL_LOCKS$)|BASH_|npm_config_|PERL5|IFS$|ENV$|SHELL$|SHELLOPTS$|BASHOPTS$|PS4$|PROMPT_COMMAND$|HOME$|PWD$|OLDPWD$|CDPATH$|RUBYOPT$|PYTHONSTARTUP$|LESSOPEN$|LESSCLOSE$|CURL_HOME$|XDG_CONFIG_|RIPGREP_CONFIG|SYSTEMD_|DOCKER_|WGETRC$|(?:https?|ftp|all)_proxy$)|(?:EDITOR|PAGER|VISUAL|BROWSER|ASKPASS|_COMMAND)$/i;
const ASSIGNS = /^([a-zA-Z_]\w*)(?:\[[^\]]*\])?\+?=([^]*)$/;

const CANT_READ = "it can't be read for sure what this starts";
const lower = (text) => text.toLowerCase();
const nameOf = ({ text }) => {
  const name = lower(basename(text.replace(/^[=!:]+(?=.)/, ""))).replace(/\.exe$/, "");
  return name.startsWith("mkfs.") ? "mkfs" : /^leptos(?:\.|$)/.test(name) ? "leptos" : name;
};
const isSure = ({ text, sure, glob, brace }) => sure && !glob && !brace && !text.includes(UNKNOWN) && !text.includes("{}");
const isOption = ({ text }) => text.startsWith("-") && text !== "-";
const textsOf = (words) => words.map(({ text }) => text);
// (the words before a --, and the ones that are no options)
const optionsOf = (words) => {
  const end = words.findIndex(({ text }) => text === "--");
  return (end < 0 ? words : words.slice(0, end)).filter(isOption);
};
const namesOf = (words) => {
  const end = words.findIndex(({ text }) => text === "--");
  return end < 0 ? words.filter((word) => !isOption(word)) : [...words.slice(0, end).filter((word) => !isOption(word)), ...words.slice(end + 1)];
};
const wordOf = (text) => ({ text, sure: true, glob: false, brace: false });
const quoted = (text) => `“${text.length > 40 ? `${text.slice(0, 40)}…` : text}”`;

/* ── places ── */
const under = (folder, text) => {
  const path = text.replace(/^~(?=\/|$)/, homedir());
  return isAbsolute(path) ? path : join(folder, path);
};
const DEVICES = new Set(["/dev/null", "/dev/stdout", "/dev/stderr", "/dev/tty"]);
// (what others left in the temp folder isn't deleted, and not run)
const TEMP_IS_OPEN = { deletes: (real) => isFresh(real), runs: (real) => isFresh(real, { missing: false }), uses: (real) => isFresh(real) };
// (x/* is as old as x)
const beforeGlob = (path) => path.replace(/\/[^/]*[*?[{][^]*$/, "") || "/";
// → "", "outside", "secret", "steers" or "unknown": where a path could lead, from any folder this may run in
function reach(text, { root, places }, use = "") {
  if (DEVICES.has(text)) return "";
  if (text.includes(UNKNOWN)) return "unknown";
  if (/^~[^/]/.test(text)) return "outside";
  let worst = "";
  for (const folder of places) {
    let place;
    try { place = locate(root, isAbsolute(text) || text.startsWith("~") ? text : join(folder, text)); } catch { return "unknown"; }
    if (place.outside && !(isTemp(place.real) && (TEMP_IS_OPEN[use]?.(beforeGlob(place.real)) ?? true))) return "outside";
    if (place.secret) worst = "secret";
    else if ((place.steers && homePlace(place.real) !== "app") || lower(place.full).split(sep).includes(".git")) worst ||= "steers";
  }
  return worst;
}
function isSecretAt(text, { root, places }) {
  if (isSecret(text)) return true;
  if (text.includes(UNKNOWN)) return false;
  return places.some((folder) => {
    try { return locate(root, isAbsolute(text) || text.startsWith("~") ? text : join(folder, text)).secret; } catch { return false; }
  });
}
const REACHED = { outside: "outside the project", secret: "a file that may hold passwords or keys", steers: "a file other programs obey", unknown: "a place that can't be read for sure" };

const withoutUrls = (text) => text.replace(/\b(?!file:)[a-z][\w+.-]*:\/\/[^\s"']*/gi, "");
// (-t/etc, --to=/etc, a=/etc)
const pathsIn = (text) => (text.startsWith("-") ? [text.replace(/^-+\w/, ""), ...(text.includes("=") ? [text.slice(text.indexOf("=") + 1)] : [])].filter((part) => part && (!text.startsWith("--") || text.includes("="))) : [text]);
function touches(words, line, verb = "changes", use = "") {
  let isName = false;
  for (const word of words) {
    if (word.text === "--") isName = true;
    const texts = word.brace ? withoutBraces(word.text) : [word.text];
    const paths = isName ? texts : texts.flatMap(pathsIn).filter((path) => !word.text.startsWith("-") || /^[~/.]|\/|\0/.test(path));
    for (const path of paths) {
      const where = reach(path, line, use);
      if (where) return `${verb} ${REACHED[where]}`;
    }
  }
  return "";
}
const realOf = (text, { root }, folder) => locate(root, isAbsolute(text) || text.startsWith("~") ? text : join(folder, text)).real;
const isAll = (places, test) => places.every((folder) => {
  try { return test(folder); } catch { return false; }
});

/* ── the home folder as the project: all that a person has ── */
// (they only show names there, or nothing at all)
const NAMES_ONLY = set("ls eza find du df cd pushd tree stat file test [ [[ echo printf realpath readlink basename dirname");
// (a folder means nothing to them, and "." or "/" may be something else)
const NO_FOLDERS = set("cat bat head tail wc jq tr cut sed awk gawk mawk sort uniq column paste od xxd less curl wget");
const ALL_OF_HOME = "goes through your whole home folder";
const SERVES = /^(?:http\.server|SimpleHTTPServer|serve|http-server|live-server)$/;
function inHome({ text, glob, brace }, name, line) {
  if (SERVES.test(text)) return "shows your home folder to other computers";
  const bare = withoutUrls(text);
  // (in a sentence, a dot behind a comma isn't this folder)
  const isSentence = /\s/.test(text) && !/^[~./]/.test(text);
  for (const part of new Set((brace ? withoutBraces(bare) : [bare]).flatMap((one) => [one, one.replace(/^-+\w/, ""), ...one.split(/[=:,@\0]/).filter((some) => !isSentence || /[\w*?[]/.test(some))]))) {
    if (!part || part.includes(UNKNOWN)) continue;
    for (const folder of line.places) {
      const real = realOf(part, line, folder);
      const [first] = relative(line.root, real).split(sep);
      const isEvery = glob && (/^(?:[*?]|\[[^\]]*\])+$/.test(first) || line.dots);
      if (isEvery || isWithin(real, line.root)) {
        if (!NAMES_ONLY.has(name) && (isEvery || !NO_FOLDERS.has(name))) return ALL_OF_HOME;
      } else if (homePlace(real) === "own" && (existsSync(real) || (glob && first.startsWith(".")))) return "uses your own settings or data";
    }
  }
  return "";
}

/* In the home folder: what would put something else where a person's old file is. sources: the names that would land in it
   when target is a folder, or null: many, and only the program knows which */
const REPLACES = "replaces a file in your home folder";
const isFolder = (path) => {
  try { return statSync(path).isDirectory(); } catch { return false; }
};
function replaces(target, line, sources = null) {
  if (!line.isHome || !target || DEVICES.has(target.text) || target.text === "-") return "";
  if (!isSure(target)) return REPLACES;
  const isNew = (path) => isAll(line.places, (folder) => isFresh(realOf(path, line, folder)));
  const isOpen = !sources || sources.some((word) => !isSure(word) || /(?:^|\/)\.{0,2}\/?$/.test(word.text));
  return line.places.every((folder) => !isFolder(realOf(target.text, line, folder))) || isOpen ? (isNew(target.text) ? "" : REPLACES)
    : sources.every(({ text }) => isNew(join(target.text, basename(text)))) ? "" : REPLACES;
}
// cp a b, cp a b folder, cp -t folder a b
function puts(rest, line) {
  const names = namesOf(rest);
  const at = rest.findIndex(({ text }) => /^(?:-[a-zA-Z]*t|--target-directory)$/.test(text));
  const attached = rest.map(({ text }) => /^(?:-[a-zA-Z]*t(?=.)|--target-directory=)([^]+)$/.exec(text)?.[1]).find(Boolean);
  const target = attached ? wordOf(attached) : at >= 0 ? rest[at + 1] : names.length > 1 ? names.at(-1) : wordOf(".");
  return replaces(target, line, names.filter((word) => word !== target));
}
const hasOption = (rest, pattern) => optionsOf(rest).some(({ text }) => pattern.test(text));
const valueOf = (rest, pattern) => {
  const at = rest.findIndex(({ text }) => pattern.test(text));
  if (at < 0) return null;
  const attached = rest[at].text.replace(pattern, "").replace(/^=/, "");
  return attached ? { ...rest[at], text: attached } : rest[at + 1] ?? null;
};
function unpacks(name, rest, line) {
  if (!line.isHome) return "";
  const first = rest[0]?.text ?? "";
  if (/tar$/.test(name)) {
    // (the letters up to an f: behind it is the name of the file)
    if (/^-?[a-eg-zA-Z]*c/.test(first) || hasOption(rest, /^-[a-eg-zA-Z]*c|^--cr/)) return replaces(/^[a-zA-Z]*f/.test(first) ? rest[1] : valueOf(rest, /^(?:-[a-eg-zA-Z]*f|--file(?==|$))/), line, []);
    const isOut = /^-?[a-zA-Z]*x/.test(first) || hasOption(rest, /^-[a-zA-Z]*x|^--(?:ex|ge)/);
    if (!isOut || /^-?[a-zA-Z]*k[a-zA-Z]*$/.test(first) || hasOption(rest, /^-[a-zA-Z]*k|^--(?:keep|skip-old)/)) return "";
    return replaces(valueOf(rest, /^(?:-[a-zA-Z]*C|--directory)/) ?? wordOf("."), line);
  }
  if (name === "unzip") return hasOption(rest, /^-\w*o/) ? replaces(valueOf(rest, /^-\w*d/) ?? wordOf("."), line) : "";
  if (name === "7z") return /^[xe]$/.test(first) && hasOption(rest, /^-y|^-ao[at]/) ? replaces(valueOf(rest, /^-o/) ?? wordOf("."), line) : "";
  return name === "cpio" || hasOption(rest, /^-\w*f|^--force/) ? REPLACES : "";
}

const literal = (text) => text.replace(/[.+^$(){}|\\]/g, "\\$&");
// (more than a shell would match, never less)
const patternOf = (glob) => new RegExp(`^${literal(glob.replace(/\[[^\]]*\]/g, "?").replace(/\{[^{}]*\}/g, "*").replace(/\*+/g, "*")).replaceAll("*", "[^]*").replaceAll("?", "[^]")}$`, "iu");
const LIKELY = [".env", ".env.local", "id_rsa", "id_ed25519", "server.pem", "server.key", "credentials.json", ".npmrc", ".netrc"];
// → what this glob would give, or null when that can't be known
function expand(glob, line) {
  const parts = glob.split("/");
  const first = parts.findIndex((part) => /[*?[{]/.test(part));
  if (first < 0) return [];
  if (glob.includes("**") || parts.filter((part) => part.includes("*")).length > 4 || parts.some((part) => part.split(/[*{]/).length > 6)) return null;
  const start = parts.slice(0, first).join("/") || (glob.startsWith("/") ? "/" : ".");
  let folders = line.places.map((folder) => (isAbsolute(start) || start.startsWith("~") ? start.replace(/^~/, homedir()) : join(folder, start)));
  for (const [i, part] of parts.slice(first).entries()) {
    const pattern = patternOf(part);
    const found = [];
    for (const folder of folders) {
      let names = [];
      try { names = /^\.\.?$|^$/.test(part) ? [part] : readdirSync(folder); } catch {}
      if ((line.looked.count += names.length) > MOST_LOOKED_AT) return null;
      for (const name of names) {
        if (!pattern.test(name) || (name.startsWith(".") && !part.startsWith(".") && !line.dots && !/^[[{]/.test(part))) continue;
        found.push(join(folder, name));
      }
    }
    folders = found;
  }
  return folders;
}
// → the name of a secret file this glob would give, or ""
function secretBehind(glob, line) {
  if (glob.includes("**")) {
    const last = patternOf(glob.split("/").at(-1));
    return LIKELY.find((name) => last.test(name)) ?? "";
  }
  const found = expand(glob, line);
  const secret = found ? found.find((path) => isSecretAt(path, line)) : glob;
  return secret ? basename(secret) : "";
}

const mayBeThere = (path, line) => !path.includes("\n") && line.places.some((folder) => {
  const full = under(folder, path);
  return existsSync(full) || (path.includes("/") && existsSync(dirname(full)));
});
function secretIn(word, line) {
  const { text, glob, brace } = word;
  if (/\/proc\/.*\/?(?:environ|cmdline|mem|fd)\b/.test(text)) return "environ";
  // (words with blanks are mostly a text, unless there is such a file)
  const isSentence = /\s/.test(text) && !/^[~./]/.test(text);
  const bare = withoutUrls(text);
  const whole = brace ? withoutBraces(bare) : [bare];
  for (const part of new Set(whole.flatMap((one) => [one, one.replace(/^-+\w/, ""), ...one.split(/[=:,@\0]/)]))) {
    if (!part || part === "." || part === "/" || (isSentence && !glob && !mayBeThere(part, line))) continue;
    if (isSecretAt(part, line)) return basename(part);
    if (glob) {
      const name = secretBehind(part, line);
      if (name) return name;
    }
  }
  return "";
}
const maySecret = (name) => `${quoted(name)} may hold passwords or keys`;

const showsToo = (name) => `also shows ${quoted(name.replace(/^\.\//, ""))}, which may hold passwords or keys`;
const TOO_MANY = "goes through too many files to know if there are passwords or keys in them";
// → why a search through all of these folders has to be asked, or ""
function secretUnder(folders, { root }, shows = () => true) {
  let count = 0;
  const wait = [...folders];
  while (wait.length) {
    const folder = wait.pop();
    let entries = [];
    try { entries = readdirSync(folder, { withFileTypes: true }); } catch {}
    for (const entry of entries) {
      if (++count > MOST_WALKED) return TOO_MANY;
      const path = join(folder, entry.name);
      if (entry.isDirectory()) {
        if (![".git", "node_modules"].includes(entry.name)) wait.push(path);
      } else if (isSecret(path) && shows(entry.name)) return showsToo(relative(root, path));
    }
  }
  return "";
}
const isInRepository = (folder) => existsSync(join(folder, ".git/objects")) || (existsSync(join(folder, ".git")) && !isFolder(join(folder, ".git"))) || (dirname(folder) !== folder && isInRepository(dirname(folder)));
// What git or rg would show, by asking it for the names alone → the same
function secretNamed(program, args, folder, line) {
  const file = programFile(program);
  // (without git its command can't start either)
  if (!file) return "";
  const { stdout, error, status } = spawnSync(file, args, { cwd: folder, encoding: "utf8", timeout: NAMING_MS, maxBuffer: 32 << 20, stdio: ["ignore", "pipe", "ignore"], env: { ...process.env, GIT_OPTIONAL_LOCKS: "0", GIT_TERMINAL_PROMPT: "0" } });
  // (ENOENT: the folder isn't there, so the command can't start in it either)
  if (error) return /^(?:ENOENT|ENOTDIR)$/.test(error.code) ? "" : TOO_MANY;
  // (then it couldn't tell: that is no yes)
  if (status > 1 && (program !== "git" || isInRepository(folder))) line.told.acts = line.told.unseen = true;
  const name = stdout.split("\0").find((one) => one && isSecret(join(folder, one)));
  return name ? showsToo(name) : "";
}

/* ── one program each: (words behind it, line, how) → why, or "" ── */
// (sed -i and perl -i put a new file where the old one was)
function rewrites(files, line) {
  const why = touches(files, line);
  if (!why) for (const { text } of files) for (const path of expand(text, line) ?? []) staysOld(locate(line.root, path).real);
  if (!why) for (const word of files) if (isSure(word)) for (const folder of line.places) staysOld(realOf(word.text, line, folder));
  return why;
}
const writes = (verb) => (rest, line) => touches(rest, line, verb);

function removes(rest, line, { fed }) {
  const targets = namesOf(rest);
  if (fed) return "deletes files that aren't named here";
  for (const word of targets) {
    if (!isSure(word)) {
      const first = word.text.replace(/^(?:\.\/+)+/, "").split("/")[0];
      const isOpen = !word.sure || word.brace || word.text.includes(UNKNOWN) || word.text.includes("{}") || /[*?[]/.test(first) || word.text.startsWith("/");
      if (isOpen) return "deletes files that aren't named here";
    }
    const where = reach(word.text, line, "deletes");
    if (where) return `deletes ${REACHED[where]}`;
    if (line.isHome && !(isSure(word) && isAll(line.places, (folder) => isFresh(realOf(word.text, line, folder))))) return "deletes files in your home folder";
    for (const folder of line.places) {
      let full;
      try { ({ full } = locate(line.root, under(folder, word.text))); } catch { return CANT_READ; }
      if (isWithin(full, line.root)) return "deletes the project itself";
    }
  }
  return "";
}

function moves(rest, line) {
  const why = touches(rest, line, "moves", "deletes");
  if (why) return why;
  const names = namesOf(rest);
  if (rest.some(({ text }) => /^-\w*t|^--t/.test(text))) names.push(...names.splice(0, 1));
  const inTemp = names.filter((word) => !isAll(line.places, (folder) => !isTemp(realOf(word.text, line, folder)))).length;
  if (inTemp && inTemp < names.length && !(inTemp === names.length - 1 && isAll(line.places, (folder) => !isTemp(realOf(names.at(-1).text, line, folder))))) return "moves files out of the project";
  return line.isHome && !names.every((word) => isSure(word) && isAll(line.places, (folder) => isFresh(realOf(word.text, line, folder)))) ? "moves files in your home folder" : "";
}

function goesTo(rest, line) {
  const names = namesOf(rest);
  if (names.length !== 1 || !isSure(names[0]) || names[0].text === "-") return "goes to a folder that can't be read for sure";
  const where = reach(names[0].text, line);
  if (where) return `goes ${where === "outside" ? "outside the project" : `to ${REACHED[where]}`}`;
  for (const folder of [...line.places]) {
    const { full } = locate(line.root, under(folder, names[0].text));
    if (!line.places.includes(full)) line.places.push(full);
    const { real, outside } = locate(line.root, full);
    if (outside && !isFresh(real)) line.told.isOldTemp = true;
  }
  return line.places.length > 64 ? "goes to too many folders" : "";
}

function shell(rest, line, { fed, name }) {
  const flags = optionsOf(rest);
  const isText = flags.some(({ text }) => /^-[a-z]*c/i.test(text) || /^--?(?:command|init-command)\b/.test(text));
  if (isText) {
    for (const { text, sure } of rest) {
      if (!sure) return CANT_READ;
      const why = nested(text.replace(/^-c|^--[\w-]+=/, ""), line, { fed });
      if (why) return why;
    }
    return "";
  }
  if (flags.length && flags.length === rest.length && /^--(?:version|help)$/.test(rest[0].text)) return "";
  const [file] = namesOf(rest);
  if (!file || file.text === "-" || flags.some(({ text }) => /^-[a-z]*s/.test(text)) || fed) return `gives ${name} commands that can't be seen`;
  return runsFile(file, line);
}
function runsFile(file, line) {
  if (!isSure(file)) return CANT_READ;
  if (nameOf(file) === "leptos") return "starts Leptos";
  const where = reach(file.text, line, "runs");
  if (where) return `runs ${REACHED[where]}`;
  willRun(file, line);
  return "";
}
// (what is in it, the check gets to see)
function willRun({ text }, line) {
  line.runsFile = true;
  if (text === "-") return;
  for (const folder of line.places) line.told.files.add(under(folder, text));
}

const CODE = [
  [/child_process|\bsubprocess\b|os\s*\.\s*(?:exec|spawn|posix_spawn)|\.\s*(?:system|popen)\b|\b(?:execSync|spawnSync|execFile|shell_exec|passthru|proc_open|pcntl_exec|popen|pty)\b|Deno\.(?:run|Command)|os\.execute|Bun\.(?:spawn|\$)/, "is code that starts programs"],
  [/\b(?:rmSync|rmdir|rmdirSync|unlink|unlinkSync|rmtree|removedirs|remove_dir_all)\b|(?:\bfs|\bpromises|\bos|\bshutil|FileUtils)\s*\.\s*(?:rm|remove|unlink|rm_rf|move)\b|File\.delete|\.unlink\(/, "is code that deletes files"],
  [/process\s*\.\s*env\b(?!\s*\??[.[])|os\s*\.\s*environ\b(?!\s*[.[])|\bENV\.(?:to_h|inspect|each)|process\.env\S*(?:KEY|TOKEN|SECRET|PASSW)|environ\S*(?:KEY|TOKEN|SECRET|PASSW)|getenv\(\W*\w*(?:KEY|TOKEN|SECRET|PASSW)/i, "is code that shows the environment"],
];
const SHELLS_OUT = /\bsystem\b|\bqx\b|\bexec\b|`/;
function code(text, name) {
  const [, why] = CODE.find(([pattern]) => pattern.test(text)) ?? [];
  if (why) return why;
  if (/^(?:perl|ruby|php|lua)/.test(name) && SHELLS_OUT.test(text)) return "is code that starts programs";
  const secret = text.split(/[\s'"`(),;=:+[\]{}<>|&$\0]+/).find((part) => part && isSecret(part));
  return secret ? maySecret(basename(secret)) : "";
}
// (node --env-file=.env server.js, dotenv -e .env -- vite: so a project's own scripts start it, and that shows nothing)
const isEnvFile = (words, at) => /^--env-file/.test(words[at]?.text) || /^--env-file\S*$/.test(words[at - 1]?.text) || (/^(?:dotenv|dotenvx|env-cmd)$/.test(words[0]?.text) && /^-[ef]$|^--file$/.test(words[at - 1]?.text));
function interpreter(rest, line, { name, command, isFed, fed }) {
  const at = rest.findIndex(({ text }) => text === "-m");
  if (/^(?:python|pypy)/.test(name) && at === 0 && rest[1]?.text === "json.tool") return second(rest.slice(2), line, /^--indent$/);
  if (/^(?:python|pypy)/.test(name) && at >= 0 && rest[at + 1]) return judge(rest.slice(at + 1), line, { command, isFed, own: true });
  const isText = rest.some(({ text }) => /^-[a-zA-Z]*[ceErpR]$|^-[ceEr]|^--?(?:eval|print|command)\b/.test(text));
  if (isText && (fed || rest.some(({ sure }) => !sure))) return CANT_READ;
  const own = line.isScript ? rest.filter((_, i) => !isEnvFile(rest, i)) : rest;
  for (const text of [...(isText || own.some(isOption) ? textsOf(own) : []), ...command.input]) {
    const why = code(text, name);
    if (why) return why;
  }
  if (/^perl|^ruby/.test(name) && rest.some(({ text }) => /^-\w*i/.test(text))) {
    const why = rewrites(rest.filter(({ text }) => !/\s|^s\W/.test(text)), line);
    if (why) return why;
  }
  const [file] = namesOf(rest);
  if (!isText && file && file.text !== "-" && nameOf(file) === "leptos") return "starts Leptos";
  const isTyped = !isText && (!file || /^-$|^\/dev\/(?:stdin|fd)|^\/proc\//.test(file.text));
  if (isTyped && (fed || (isFed && !rest.some(({ text }) => /^--(?:test|version|help)|^-[vVh]$/.test(text))))) return `gives ${name} code that can't be seen`;
  if (file && !isText) willRun(file, line);
  return "";
}

/* ── git ── */
// Only with these options is one of these harmless; true: with any.
const SMALL = /^-(?:q|v|vv|n|-quiet|-verbose|-progress|-no-progress|-dry-run)$/;
const GIT = {
  status: true, log: true, show: true, blame: true, annotate: true, shortlog: true, describe: true, "rev-parse": true, "rev-list": true, "ls-files": true, "ls-tree": true, "cat-file": true, "merge-base": true, "name-rev": true, "for-each-ref": true, "show-ref": true, "show-branch": true, "check-ignore": true, "check-attr": true, "diff-tree": true, "diff-index": true, "diff-files": true, "count-objects": true, whatchanged: true, cherry: true, "range-diff": true, "ls-remote": true, var: true, version: true, help: true, "--version": true, "--help": true, init: true, add: true, commit: true, diff: true, grep: true, "format-patch": true, archive: true, stage: true,
  fetch: /^-(?:p|t|-all|-prune|-tags|-no-tags|-unshallow|-depth=\d+)$/, pull: /^-(?:-ff-only|-no-rebase|-ff|-no-ff|-no-edit|-tags|-autostash|-all|-prune)$/,
  clone: /^-(?:b|-branch(?:=.*)?|-depth(?:=\d+)?|-single-branch|-recursive|-recurse-submodules|-no-tags|-shallow-submodules|-filter=.*)$/,
  merge: /^-(?:m|-no-ff|-ff-only|-ff|-no-edit|-squash|-no-commit|-no-squash|-continue)$/, "cherry-pick": /^-(?:x|-no-commit|-no-edit|-continue)$/, revert: /^-(?:-no-commit|-no-edit|-continue)$/,
  apply: /^-(?:R|3|p\d|-check|-stat|-reverse|-3way|-index|-cached|-whitespace=\w+)$/, am: /^-(?:3|-3way|-continue)$/,
  switch: /^-(?:c|d|t|-create|-detach|-track|-guess|-no-guess)$/, restore: /^-(?:S|-staged)$/, reset: /^-(?:-soft|-mixed)$/,
  branch: /^-(?:a|r|l|d|m|-all|-list|-remotes|-show-current|-merged|-no-merged|-contains|-no-contains|-(?:sort|format|points-at|contains|merged|no-merged|column|color)=.*|-no-color|-no-column|-track|-no-track)$/,
  tag: /^-(?:a|m|l|n\d*|s|-list|-annotate|-message(?:=.*)?|-contains|-merged|-(?:sort|format|points-at|contains)=.*)$/,
  rm: /^-(?:r|-cached|-ignore-unmatch)$/, mv: /^-(?:k)$/, config: /^-(?:l|z|-list|-get|-get-all|-get-regexp|-show-origin|-show-scope|-global|-local|-system|-worktree|-includes)$/,
  remote: /^$/, stash: /^-(?:u|a|p|m|k|-include-untracked|-all|-patch|-message(?:=.*)?|-keep-index|-staged|-index|-stat)$/, worktree: /^-(?:b|-detach|-porcelain)$/, submodule: /^-(?:-init|-recursive|-cached)$/, bisect: /^$/, notes: /^$/,
};
const FIRST = { stash: /^(?:push|save|list|show|apply|pop)$/, worktree: /^(?:list|add)$/, submodule: /^(?:status|summary|update|init)$/, remote: /^(?:show|get-url)$/, notes: /^(?:list|show)$/, bisect: /^(?:start|good|bad|old|new|skip|log|reset|run|view)$/, config: /^(?:list|get)$/ };
const HARMLESS_CONFIG = /^(?:user\.(?:name|email)|color\.[\w.]+|core\.(?:quotepath|autocrlf|abbrev)|advice\.\w+|log\.\w+|init\.defaultbranch|commit\.gpgsign)=/i;

// git obeys the settings of a bare repository that it finds on its way up: files like any other in the project
function isBareAround(folder) {
  for (let at = folder; ; at = dirname(at)) {
    let names = [];
    try { names = readdirSync(at); } catch {}
    if (names.includes(".git")) return false;
    if (["HEAD", "objects", "refs"].every((name) => names.includes(name))) return true;
    if (dirname(at) === at) return false;
  }
}
const PATCH = /^-[a-zA-Z]*[puUW]|^-[a-zA-Z]*c$|^-L|^--(?:patch|cc|unified|function-context|binary|word-diff|color-words)/;
const NO_TEXT = /^--(?:stat|shortstat|numstat|name-only|name-status|summary|quiet|check|no-patch|dirstat|raw|compact-summary)|^-[sq]$/;
// (behind another option it may be the value of that one: git show --before --stat)
const ALONE = /=|^-\d+$|^--(?:oneline|cached|staged|no-color|no-ext-diff|all|graph|decorate|merges|no-merges|first-parent|reverse|no-renames|stat|shortstat|numstat|name-only|name-status|summary|no-patch|quiet)$/;
function showsSecret(sub, after, folders, line) {
  const flags = textsOf(optionsOf(after));
  const isValue = (all, i) => i > 0 && all[i - 1].startsWith("-") && ![ALONE, NO_TEXT, PATCH].some((one) => one.test(all[i - 1]));
  const isShort = textsOf(after).some((text, i, all) => NO_TEXT.test(text) && !isValue(all, i));
  const texts = textsOf(after).filter((text) => !text.includes(UNKNOWN));
  const isPatch = flags.some((text) => PATCH.test(text));
  let args;
  if (sub === "grep") {
    if (flags.some((text) => /^-[a-zA-Z]*[lLcq]|^--(?:files|name-only|count|quiet)/.test(text))) return "";
    args = ["grep", "-l", "-z", ...texts];
  } else {
    if (sub === "stash" && !/^(?:show|list)$/.test(texts[0])) return "";
    if (flags.some((text) => /^--out/.test(text)) || !(isPatch || (/^(?:diff|show)$/.test(sub) && !isShort))) return "";
    args = [sub, ...(sub === "stash" ? [texts.shift()] : []), "--name-only", "-z", "--no-ext-diff", "--no-textconv", ...(sub === "diff" ? [] : ["--format="]), ...texts.filter((text, i) => /^-[SGL]/.test(text) || isValue(texts, i) || !(NO_TEXT.test(text) || PATCH.test(text)))];
  }
  return folders.map((folder) => secretNamed("git", ["-c", "core.fsmonitor=false", "--no-pager", ...args], folder, line)).find(Boolean) ?? "";
}

function git(rest, line, how) {
  let at = 0;
  let folders = [...line.places];
  for (; rest[at] && isOption(rest[at]); at++) {
    const { text, sure } = rest[at];
    if (!sure) return CANT_READ;
    if (/^(?:--version|--help|-v|-h)$/.test(text)) break;
    if (/^(?:--no-pager|-P|-p|--paginate|--no-optional-locks|--literal-pathspecs|--bare)$/.test(text)) continue;
    const [option, attached] = text.startsWith("--") ? text.split(/=([^]*)/) : [text];
    const value = attached === undefined ? rest[++at] : wordOf(attached);
    if (!value || !isSure(value)) return CANT_READ;
    if (option === "-c") {
      if (!HARMLESS_CONFIG.test(value.text)) return "changes git's settings for this";
    } else if (/^(?:-C|--git-dir|--work-tree)$/.test(option)) {
      const where = reach(value.text, line, "uses");
      if (where === "outside" || where === "unknown" || (where && option !== "--git-dir")) return `runs git ${REACHED[where]}`;
      if (option === "--git-dir" && !where) return "runs git with settings from the project's files";
      if (option === "-C") folders = folders.map((folder) => under(folder, value.text));
    } else return `gives git the option ${quoted(option)}`;
  }
  const sub = rest[at];
  if (!sub) return how.fed ? CANT_READ : "";
  if (!isSure(sub)) return CANT_READ;
  const after = rest.slice(at + 1);
  const options = optionsOf(after);
  const names = namesOf(after);
  const told = quoted(`git ${sub.text}`);
  if (folders.some(isBareAround)) return "runs git with settings from the project's files";
  if (!isOwnRepository({ ...line, places: folders })) line.told.unseen = true;
  if (sub.text === "push") return "is a git push";
  if (sub.text === "checkout") return checksOut(after, line);
  if (!Object.hasOwn(GIT, sub.text)) return `${told} can lose work or do anything`;
  if (sub.text === "submodule" && names[0]?.text === "foreach") return wrapped(after.slice(1), line, { ...how, strict: true });
  if (sub.text === "bisect" && names[0]?.text === "run") return wrapped(after.slice(1), line, { ...how, strict: true });
  const allowed = GIT[sub.text];
  if (allowed !== true) {
    if (how.fed || after.some((word) => !word.sure || word.brace)) return CANT_READ;
    const wrong = options.find(({ text }) => !allowed.test(text) && !SMALL.test(text));
    if (wrong) return `${told} with ${quoted(wrong.text)} can lose work`;
  }
  const first = names[0]?.text;
  if (FIRST[sub.text] && first !== undefined && !FIRST[sub.text].test(first)) {
    // (git config user.name only tells it)
    if (sub.text !== "config" || (names.length > 1 && !options.some(({ text }) => /^--get/.test(text)))) return `${quoted(`git ${sub.text} ${first}`)} changes git's settings or loses work`;
  }
  if (sub.text === "restore" && !options.some(({ text }) => /^(?:-S|--staged)$/.test(text))) return `${told} throws changes away`;
  if (/^(?:fetch|pull|clone|ls-remote)$/.test(sub.text)) {
    if (names.some(({ text }) => text.includes("::") || text.startsWith("+")) || options.some(({ text }) => /^--(?:upl|exec|serv)/.test(text))) return `${told} with a source that can run programs`;
    if (sub.text === "clone" && names[1]) return touches(names.slice(1), line, "writes");
  }
  if (sub.text === "grep" && options.some(({ text }) => /^-\w*O|^--op/.test(text))) return "makes git grep start a program";
  if (options.some(({ text }) => /^--(?:ext-d|exec|remote|unsafe)/.test(text))) return `${told} may start another program`;
  if (sub.text === "init") return touches(after, line, "writes");
  if (/^(?:mv|worktree)$/.test(sub.text)) return touches(names.slice(sub.text === "worktree" ? 1 : 0), line);
  if (sub.text === "rm" && !options.some(({ text }) => text === "--cached")) return removes(after, line, how);
  return leads(after, line) || (/^(?:diff|show|log|whatchanged|stash|grep|diff-(?:tree|index|files))$/.test(sub.text) ? showsSecret(sub.text, after, folders, line) : "");
}
function checksOut(after, line) {
  const flags = textsOf(optionsOf(after));
  const names = namesOf(after);
  const why = "a git checkout can throw changes away";
  if (after.some((word) => !isSure(word)) || after.some(({ text }) => text === "--")) return why;
  if (flags.some((text) => !/^(?:-b|-q|-t|--quiet|--track|--detach|--orphan)$/.test(text))) return why;
  if (flags.includes("-b") || flags.includes("--orphan")) return names.length <= 2 ? "" : why;
  if (names.length !== 1) return names.length ? why : "";
  const [{ text }] = names;
  // (a name that is also a file: git would put that file back)
  const isFile = line.places.some((folder) => {
    const [top] = text.split("/");
    try { return readdirSync(folder).includes(top); } catch { return true; }
  });
  return isFile || /^[.:~/]/.test(text) ? why : "";
}

/* ── package managers ── */
const GLOBAL = /^-[a-zA-Z]*g|^--g(?:l|$)|^--loc/;
const NPM_KNOWN = set("test t tst run run-script rum urn install i in ins inst insta instal add ci clean-install install-test it list ls ll la outdated view info show v audit why explain start stop restart pack prune dedupe ddp update up upgrade uninstall un unlink remove rm r fund help docs home bugs repo doctor root prefix bin search find ping version whoami query rebuild rb exec x dlx create init sbom shrinkwrap");
const NPM_BAD = set("publish unpublish login logout adduser add-user signup token owner author access deprecate undeprecate dist-tag dist-tags hook org team profile star unstar config c set get global link ln self-update env setup server plugin policies upgrade-interactive whoami trust edit explore stage");
const NPM_OPTION = /^--(?:prefix|dir|cwd|filter|workspace|loglevel|registry|cache|userconfig)$|^-[CFw]$/;
const RUNS_PACKAGE = set("exec x dlx create init");
// npm-run-all clean "build:*": more scripts
function runsAll(rest, line) {
  const wanted = namesOf(rest).map(({ text }) => patternOf(text.split(" ")[0]));
  return line.places.map((place) => packageAt(place)).map((found) => (found ? Object.keys(found.scripts).filter((name) => wanted.some((one) => one.test(name))).map((name) => scriptsIn(found, [name], line)).find(Boolean) : "")).find(Boolean) ?? "";
}
const INSTALLS = /^(?:i|in|ins|inst|insta|instal|install|add|ci|clean-install|it|install-test|rebuild|rb)$/;
const BY_INSTALLING = ["preinstall", "install", "postinstall", "prepublish", "preprepare", "prepare", "postprepare"];
const ELSEWHERE = /^--(?:workspace|prefix|cwd|dir|filter|recursive|include-w)|^-[wCFr]/;

/* ── the scripts of package.json ── */
function packageAt(from) {
  for (let folder = from; ; folder = dirname(folder)) {
    let text;
    try { text = readFileSync(join(folder, "package.json"), "utf8"); } catch {}
    if (text !== undefined) {
      let scripts;
      try { ({ scripts } = JSON.parse(text)); } catch {}
      return { folder, scripts: Object(scripts) };
    }
    if (dirname(folder) === folder) return null;
  }
}
// They are more of the same line, and may have been written a moment ago. → why, or "". args: what is given to the last one
function scriptsIn({ folder, scripts }, names, line, args = "", how = {}) {
  for (const name of names) {
    const text = scripts[name];
    const id = JSON.stringify([folder, name, args]);
    if (typeof text !== "string" || line.told.scripts.has(id)) continue;
    line.told.scripts.add(id);
    if (line.depth >= MOST_NESTED) return CANT_READ;
    const inner = { ...line, depth: line.depth + 1, places: [folder], runsFile: false, others: false, fetches: false, isScript: true };
    const why = reads(name === names.at(-1) ? text + args : text, inner, how);
    if (why) return `script ${quoted(name)}: ${why}`;
  }
  return "";
}
function runsScript(name, words, line, how) {
  const args = words[0]?.text === "--" ? words.slice(1) : words;
  const given = args.filter(({ sure }) => sure).map(({ text }) => ` '${text.replaceAll("'", "'\\''")}'`).join("");
  let isMissing = how.isElsewhere;
  for (const place of line.places) {
    const found = packageAt(place);
    if (typeof found?.scripts[name] !== "string") {
      isMissing ||= how.name !== "npm" || line.places.length === 1;
      continue;
    }
    const why = scriptsIn(found, [`pre${name}`, `post${name}`], line) || scriptsIn(found, [name], line, given, { fed: args.some(({ sure }) => !sure) });
    if (why) return why;
  }
  if (!isMissing) return "";
  if (name === "env") return "shows the environment";
  line.told.unseen = true;
  // (without such a script it is a program in node_modules, for all but npm)
  return how.name === "npm" ? "" : wrapped([wordOf(name), ...args], line, { ...how, strict: true });
}
function npm(rest, line, how) {
  const { name } = how;
  if (name === "bun" && isOption(rest[0] ?? wordOf("")) && rest.some(({ text }) => /^-[ep]|^--(?:eval|print)/.test(text))) return interpreter(rest, line, how);
  let at = 0;
  for (; rest[at] && isOption(rest[at]); at++) {
    if (/^--(?:script-s|userc|globalc)/.test(rest[at].text)) return `gives ${name} other settings`;
    if (GLOBAL.test(rest[at].text)) return "installs for the whole computer";
    if (NPM_OPTION.test(rest[at].text)) at++;
  }
  const sub = rest[at];
  if (!sub) return how.fed ? CANT_READ : "";
  if (!isSure(sub)) return CANT_READ;
  const after = rest.slice(at + 1);
  const told = quoted(`${name} ${sub.text}`);
  if ((NPM_BAD.has(sub.text) || SENDS.test(sub.text)) && !(sub.text === "whoami" && name === "npm")) return `${told} changes something online or for the whole computer`;
  if (name === "yarn" && sub.text === "npm") return npm(after, line, how);
  const known = { ...how, isElsewhere: optionsOf(rest).some(({ text }) => ELSEWHERE.test(text)) };
  if (/^(?:run|run-script|rum|urn)$/.test(sub.text)) {
    if (after[0] && !after[0].sure) return CANT_READ;
    const [script] = namesOf(after);
    return sends(script, told) || leads(rest, line) || (script ? runsScript(script.text, after.slice(after.indexOf(script) + 1), line, known) : "");
  }
  if (/^(?:test|t|tst|start|stop|restart)$/.test(sub.text)) return leads(rest, line) || runsScript(sub.text.replace(/^ts?t?$/, "test"), after, line, known);
  if (RUNS_PACKAGE.has(sub.text) && after.length) return wrapped(after, line, { ...how, name: "npx", strict: true });
  if (!NPM_KNOWN.has(sub.text)) {
    if (name === "npm") return `${told} isn't a command that is known`;
    return sends(sub, told) || (line.places.some((place) => typeof packageAt(place)?.scripts[sub.text] === "string") ? runsScript(sub.text, after, line, known) : wrapped(rest.slice(at), line, { ...how, strict: false }));
  }
  if (optionsOf(after).some(({ text }) => GLOBAL.test(text))) return "installs for the whole computer";
  if (optionsOf(after).some(({ text }) => /^--(?:script-s|userc|globalc)/.test(text))) return `gives ${name} other settings`;
  if (INSTALLS.test(sub.text)) {
    installs(after.filter((_, i) => !NPM_OPTION.test(after[i - 1]?.text ?? "")), line);
    const why = line.places.map((place) => packageAt(place)).map((found) => (found ? scriptsIn(found, BY_INSTALLING, line) : "")).find(Boolean);
    if (why) return why;
  }
  return leads(rest, line);
}
// (whether the user asked for these is seen where their words are)
function installs(words, line) {
  for (const { text } of namesOf(words)) if (!/^\.{0,2}(?:\/|$)|^file:/.test(text)) line.told.packages.add(text);
}
const sends = (word, told) => (word?.text.split(/[:._/-]/).some((part) => SENDS_PART.test(part)) ? `${quoted(word.text)} (${told}) may send something out`.slice(0, 80) : "");
// (options that point out of the project)
function leads(words, line) {
  const values = words.filter(({ text }, i) => i && isOption(words[i - 1]) && /^(?:[~/]|\.\.(?:\/|$))/.test(text));
  return touches([...optionsOf(words), ...values].filter(({ text }) => !/\s/.test(text)), line, "uses", "uses");
}

function pip(rest, line, { own, path = "" }) {
  const [sub] = namesOf(rest);
  if (sub && !isSure(sub)) return CANT_READ;
  if (sub && !/^(?:install|uninstall|list|show|freeze|check|download|help|inspect|index|wheel|hash|debug)$/.test(sub.text)) return `${quoted(`pip ${sub.text}`)} changes how pip works`;
  if (rest.some(({ text }) => /^--(?:user|break|sys|root|target|prefix)|^-t/.test(text))) return "installs outside the project";
  const isOwn = own ? line.venv : line.venv || (path.includes("/") && !reach(path, line));
  if (sub?.text === "install") installs(rest.filter((word, i) => word !== sub && !/^(?:-[rce]|--(?:req|con|edi|index|extra|find)[\w-]*)$/.test(rest[i - 1]?.text ?? "")), line);
  return /install$/.test(sub?.text ?? "") && !isOwn ? "installs for the whole computer" : leads(rest, line);
}
const rule = (bad, why) => (rest, line, how) => {
  const [sub] = namesOf(rest).filter(({ text }) => !text.startsWith("+"));
  if (sub && !isSure(sub)) return CANT_READ;
  if (sub && bad.test(sub.text)) return why;
  if (sub && SENDS.test(sub.text)) return "sends something out";
  if (sub && how.adds?.test(sub.text)) installs(rest.filter((word) => word !== sub), line);
  return how.runs?.test(sub?.text ?? "") ? wrapped(rest.slice(rest.indexOf(sub) + 1), line, { ...how, strict: true }) : leads(rest, line);
};

/* ── the network ── */
const LOCAL = /^(?:https?:\/\/)?(?:localhost|127\.\d+\.\d+\.\d+|0\.0\.0\.0|\[::1\])(?::\d*)?(?:[/?#]|$)/i;
// (who may talk to that one, may do anything)
const DOCKERS = /^(?:https?:\/\/)?[^/]*:0*237[5-7](?:\D|$)/i;
const CURL_VALUES = "AbcCdDeEFhHKmoPQrtTuUwxXyYz";
const CURL_LONG = ["data", "data-ascii", "data-binary", "data-raw", "data-urlencode", "json", "form", "form-string", "upload-file", "config", "quote", "url-query", "netrc", "netrc-file", "mail-from", "mail-rcpt", "telnet-option", "variable"];
// (what stands behind these is no address)
const CURL_LONG_VALUES = set("request header user user-agent referer range cookie cookie-jar output output-dir write-out dump-header max-time connect-timeout retry retry-delay retry-max-time max-redirs max-filesize limit-rate speed-limit speed-time cacert cert key");
const FETCHES = /^(?:get|head|options)$/i;
const CHANGES = /^(?:post|put|patch)$/i;
function curl(given, line, how) {
  // (it reads --data=x like --data x)
  const rest = given.flatMap((word) => {
    const [, option, value] = /^--(?:expand-)?([\w-]+)(?:=([^]*))?$/.exec(word.text) ?? [];
    return option ? [{ ...word, text: `--${option}` }, ...(value === undefined ? [] : [{ ...word, text: value }])] : [word];
  });
  if (rest.some(({ text }) => /%output/i.test(text))) return "writes files that aren't named here";
  if (how.fed || rest.some((word) => !word.sure || word.brace)) return "sends or fetches something that can't be read for sure";
  const sendsData = "sends something out";
  const urls = [];
  let isSending = false;
  let isElsewhere = false;
  for (let i = 0; i < rest.length; i++) {
    const { text } = rest[i];
    if (text.startsWith("--")) {
      const option = text.slice(2);
      if (option === "url" || option === "fail" || option === "form-escape") continue;
      if (/^(?:data(?:-ascii|-binary|-raw|-urlencode)?|json|form|form-string)$/.test(option)) {
        isSending = true;
        i++;
        continue;
      }
      if (CURL_LONG.some((long) => long.startsWith(option)) || option.startsWith("data") || option.startsWith("form")) return sendsData;
      if (/^(?:pro|prep|soc|conn|res|doh|unix|abs|next|int|loc|follow)/.test(option)) isElsewhere = true;
      if ("request".startsWith(option) && option.length > 2 && !FETCHES.test(rest[i + 1]?.text ?? "")) {
        if (!CHANGES.test(rest[i + 1]?.text ?? "")) return sendsData;
        isSending = true;
        i++;
        continue;
      }
      if (/^(?:out|cre|dum|tra|std|coo|hsts|lib|etag-s)/.test(option) && rest[i + 1] && !isOption(rest[i + 1])) {
        const why = touches([wordOf(rest[i + 1].text)], line, "writes") || (/^out/.test(option) ? replaces(rest[i + 1], line, []) : "");
        if (why && rest[i + 1].text !== "-") return why;
      }
      if (CURL_LONG_VALUES.has(option)) i++;
    } else if (isOption(rest[i])) {
      for (let k = 1; k < text.length; k++) {
        const letter = text[k];
        if ("TKQnt".includes(letter)) return sendsData;
        // (-L: an answer may send the same on to another one)
        if (letter === ":" || letter === "L") isElsewhere = true;
        if (!CURL_VALUES.includes(letter)) continue;
        const value = text.slice(k + 1) || (rest[++i]?.text ?? "");
        if (letter === "x") isElsewhere = true;
        if (letter === "d" || letter === "F") isSending = true;
        if (letter === "X" && !FETCHES.test(value)) {
          if (!CHANGES.test(value)) return sendsData;
          isSending = true;
        }
        if ("ocD".includes(letter) && value !== "-") {
          const why = touches([wordOf(value)], line, "writes") || replaces(wordOf(value), line, []);
          if (why) return why;
        }
        break;
      }
    } else if (/^file:/i.test(text)) return "reads files outside the project";
    else {
      urls.push(text);
      if (!LOCAL.test(text)) line.fetches = true;
    }
  }
  const folder = rest.findIndex(({ text }) => text === "--output-dir");
  if (folder >= 0 && replaces(rest[folder + 1], line)) return REPLACES;
  // (-O: under its own name)
  if (line.isHome && rest.some(({ text }) => /^-[a-zA-Z]*O|^--remote-name/.test(text))) {
    const why = urls.map((url) => replaces(wordOf(basename(url.replace(/[?#][^]*$/, ""))), line)).find(Boolean);
    if (why) return why;
  }
  // (a server on this computer is no other computer)
  return isSending && (isElsewhere || !urls.length || !urls.every((url) => LOCAL.test(url) && !DOCKERS.test(url))) ? sendsData : "";
}
function wget(rest, line, how) {
  if (how.fed || rest.some((word) => !word.sure || word.brace)) return "sends or fetches something that can't be read for sure";
  if (rest.some(({ text }) => /^--(?:pos|bod|met|exe|con|use-a|inp|pref)|^-[a-zA-Z]*[ei]/.test(text) && !/^--(?:content|connect|convert|continue)/.test(text))) return "sends something out, or with other settings";
  if (!namesOf(rest).every(({ text }) => LOCAL.test(text))) line.fetches = true;
  return touches(rest.map((word) => wordOf(withoutUrls(word.text))).filter(({ text }) => text && text !== "-" && !/^-O-/.test(text)), line, "writes") || replaces(valueOf(rest, /^(?:-[a-zA-Z]*O|--output-document)/), line, []);
}
// What may stand behind a curl in a pipe.
const RUNS_TEXT = /\b(?:exec|eval|compile|pickle|marshal|yaml|Function|vm|runIn\w+|importlib|__import__|getattr|loads?_module|runpy|interact|InteractiveConsole)\b|\bimport\s*\(|\brequire\b/;
const TAKES_CODE = [[/^(?:python|pypy)/, /^-c$/], [/^(?:node|tsx)/, /^-(?:e|p|pe)$/], [/^(?:perl|ruby)/, /^-(?:e|pe)$/]];
// (its code has to come first: python3 - -c and python3 -i -c still run what comes in)
function readsOnly(name, words) {
  const rest = textsOf(words.slice(words.findIndex((word) => nameOf(word) === name) + 1));
  if (/^(?:python|pypy)/.test(name) && rest[0] === "-m" && rest[1] === "json.tool") return true;
  return TAKES_CODE.some(([program, option]) => program.test(name) && option.test(rest[0] ?? "")) && rest.length > 1 && !rest.slice(2).some((text) => text.startsWith("-")) && !rest.some((text) => RUNS_TEXT.test(text));
}
const FILTERS = set("grep egrep fgrep rg head tail jq wc sort uniq cut tr sed awk cat less tee column xxd od hexdump md5sum sha1sum sha256sum shasum base64 file tidy nl xmllint fold strings");

/* ── the others ── */
const UNNAMED_IN_HOME = "uses files in your home folder that aren't named here";
const nameIn = (words) => nameOf(words.find(({ text }) => !KEYWORDS.has(text) && !ASSIGNS.test(text)) ?? wordOf(""));
// (find . | while read -r f; do cat "$f"; done, cat $(ls): like xargs)
const takesFound = (words, commands) => words.some(({ text }) => !ASSIGNS.test(text) && text.includes(UNKNOWN)) && !NAMES_ONLY.has(nameIn(words)) && commands.some((one) => /^(?:find|ls)$/.test(nameIn(one.words)));
function finds(rest, line, how) {
  if (rest.some(({ text }) => /^-(?:delete|fprint|fprintf|fprint0|fls)$/.test(text)) || rest.some((word) => !word.sure && word.text.startsWith("-"))) return "deletes or writes files that aren't named here";
  for (const [i, { text }] of rest.entries()) {
    if (!/^-(?:exec|execdir|ok|okdir)$/.test(text)) continue;
    if (line.isHome) return UNNAMED_IN_HOME;
    const end = rest.findIndex((word, k) => k > i && (word.text === ";" || word.text === "+"));
    const why = judge([...rest.slice(i + 1, end < 0 ? undefined : end), { ...wordOf(UNKNOWN), sure: false }], line, { ...how, fed: true });
    if (why) return why;
  }
  return "";
}
// Its strings and patterns apart, so that what is left is code → { bare: with a \1 and the number of a string in its place, strings }
function awkCode(text) {
  const strings = [];
  let bare = "";
  for (let at = 0; at < text.length;) {
    const [found, string] = /^(?:"((?:[^"\\]|\\[^])*)"|#[^\n]*)/.exec(text.slice(at)) ?? (/[\w)\]$\x01]\s*$/.test(bare) ? [] : /^\/(?:[^/\\\n]|\\.)*\//.exec(text.slice(at))) ?? [];
    if (string !== undefined) bare += `\x01${strings.push(string.replace(/\\(.)/g, "$1")) - 1}\x01`;
    else bare += found ? " 0 " : text[at];
    at += found?.length ?? 1;
  }
  return { bare, strings };
}
function awk(rest, line) {
  const isUnnamed = "that aren't named here";
  const files = [];
  for (const [i, { text }] of rest.entries()) {
    const before = rest[i - 1]?.text ?? "";
    if (/^(?:-f|--file)$/.test(before)) {
      const why = runsFile(rest[i], line);
      if (why) return why;
      continue;
    }
    if (/^(?:-[vF]|--(?:assign|field-separator))$/.test(before) || /^-[vF]./.test(text)) continue;
    if (!isOption({ text }) && !/^-i$|^--include$/.test(before)) files.push(rest[i]);
    const { bare, strings } = awkCode(text);
    if (/\bsystem\s*\(|@load|@\s*\w+\s*\(|(?<!\|)\|(?!\|)/.test(bare)) return "makes awk start a program";
    if (/\bENVIRON\b(?!\s*\[\s*\x01)/.test(bare) || (/\bENVIRON\b/.test(bare) && strings.some((one) => SECRET_NAME.test(one)))) return "shows the environment";
    const secret = strings.find((one) => isSecretAt(one, line));
    if (secret) return maySecret(basename(secret));
    const named = (target) => strings[/^\x01(\d+)\x01$/.exec(target.trim())?.[1]];
    for (const [, statement] of bare.matchAll(/\bprintf?\b([^;}\n]*)/g)) {
      let open = statement;
      while (/\([^()]*\)/.test(open)) open = open.replace(/\([^()]*\)/g, " 0 ");
      const [, mark, target] = /(>{1,2})([^]*)$/.exec(open) ?? [];
      if (target === undefined) continue;
      const why = named(target) === undefined ? `writes files ${isUnnamed}` : touches([wordOf(named(target))], line, "writes") || (mark === ">" ? replaces(wordOf(named(target)), line, []) : "");
      if (why) return why;
    }
    for (const [, target] of bare.matchAll(/\bgetline\b[^;}\n<]*<\s*(\x01\d+\x01|[^\s;)}]*)/g)) if (named(target) === undefined) return `reads files ${isUnnamed}`;
  }
  return rest.some(({ text }) => /^(?:-i|--include=?)?(?:.*\/)?inplace(?:\.awk)?$/.test(text)) ? touches(files.slice(1), line) : "";
}

// Reads a sed script → { starts: a program, writes, reads: files }, or null when it can't be read for sure
function sedScript(text) {
  const found = { starts: false, writes: [], reads: [] };
  let at = 0;
  const take = (pattern) => {
    const [all] = new RegExp(`^(?:${pattern.source})`, pattern.flags).exec(text.slice(at)) ?? [];
    at += all?.length ?? 0;
    return all;
  };
  // (from behind one mark to behind the next)
  const past = (mark, isPattern = false) => {
    while (at < text.length && text[at] !== mark) if (!isPattern || !take(/\[\^?\]?(?:\[:\w+:\]|[^\]])*\]/)) at += text[at] === "\\" ? 2 : 1;
    return text[at++] === mark;
  };
  const address = () => {
    if (take(/\/|\\[^\n]/)) return past(text[at - 1], true) && (take(/[IM]*/), true);
    return Boolean(take(/\$|[+~]?[\d\0]+(?:~[\d\0]+)?/));
  };
  while (take(/[\s;]+/) || at < text.length) {
    if (at >= text.length) break;
    if (take(/#[^\n]*/) || take(/\}/)) continue;
    if (address() && take(/\s*,\s*/) !== undefined && !address()) return null;
    take(/[\s!]+/);
    const does = text[at++];
    if (does === undefined) return null;
    if (does === "{") continue;
    if ("aic".includes(does)) take(/(?:[^\\\n]|\\[^])*/);
    else if (does === ":") take(/[^\s;]*/);
    else if ("btT".includes(does)) take(/[^;}\n]*/);
    else if ("rRwW".includes(does)) found["rR".includes(does) ? "reads" : "writes"].push(take(/[^\n]*/).trim());
    else if (does === "e") {
      found.starts = true;
      take(/[^\n]*/);
    } else if (does === "s" || does === "y") {
      const mark = text[at++];
      if (mark === undefined || !past(mark, does === "s") || !past(mark)) return null;
      if (does === "s" && take(/[gpiIMm\d\0]*/) !== undefined) {
        for (let flag; (flag = take(/[ew][gpiIMm\d]*/));) {
          if (flag[0] === "e") found.starts = true;
          else {
            at -= flag.length - 1;
            found.writes.push(take(/[^\n]*/).trim());
          }
        }
      }
    } else if ("qQlLv".includes(does)) take(/ *[\w.]*/);
    else if (!"=dDgGhHnNpPxzF".includes(does)) return null;
    if (at < text.length && !take(/[ \t]*(?=[;\n}#]|$)/) && !/[;\n}#]/.test(text[at])) return null;
  }
  return found;
}
function sed(rest, line) {
  const scripts = [];
  let files = [];
  let inPlace = false;
  let isGiven = false;
  for (let i = 0, isName = false; i < rest.length; i++) {
    const word = rest[i];
    const { text } = word;
    if (isName || !isOption(word)) {
      files.push(word);
      continue;
    }
    if (text === "--") isName = true;
    const [, letter, long, value] = /^(?:-[nrEsuz]*([efil])|--(expression|file|in-place|line-length)(?==|$))=?([^]*)$/.exec(text) ?? [];
    const does = letter ?? long?.[0];
    if (does === "i") inPlace = true;
    if (!["e", "f", "l"].includes(does)) continue;
    const given = value ? wordOf(value) : rest[++i];
    if (!given) return CANT_READ;
    if (does !== "l") isGiven = true;
    if (does === "e") scripts.push(given.text);
    const why = does === "f" ? runsFile(given, line) : "";
    if (why) return why;
  }
  // (sed -i '' … as it is written on a Mac)
  if (inPlace && files[0]?.text === "") files = files.slice(1);
  if (!isGiven && files.length) scripts.push(files.shift().text);
  for (const script of scripts) {
    const found = sedScript(script);
    if (!found) return CANT_READ;
    if (found.starts) return "makes sed start a program";
    const secret = found.reads.find((path) => isSecretAt(path, line));
    if (secret) return maySecret(basename(secret));
    const why = touches(found.writes.map(wordOf), line, "writes") || found.writes.map((path) => replaces(wordOf(path), line, [])).find(Boolean);
    if (why) return why;
  }
  return inPlace ? rewrites(files, line) : "";
}

const GREP_VALUES = { letters: "ABCmefdD", long: /^--(?:after-context|before-context|context|max-count|regexp|file|include|exclude|exclude-dir|directories|devices|label|color)$/ };
const RG_VALUES = { letters: "ABCmefgtTjMErd", long: /^--(?:after-context|before-context|context|max-count|regexp|file|i?glob|type|type-not|type-add|type-clear|threads|max-columns|encoding|replace|max-depth|max-filesize|sort|sortr|color|colors|engine|context-separator|field-match-separator|ignore-file|path-separator)$/ };
// → { names: the folders and files to search in, options: without their values, kept: those for which keep(option) is true, with their values }
function searchWords(words, { letters, long }, keep = () => false) {
  const names = [];
  const kept = [];
  const options = [];
  let hasPattern = false;
  let i = 0;
  const option = (name, attached) => {
    const value = attached || words[++i]?.text;
    if (/^(?:-[ef]|--(?:regexp|file))$/.test(name)) hasPattern = true;
    else if (keep(name) && value && !value.includes(UNKNOWN)) kept.push(...(name.startsWith("--") ? [`${name}=${value}`] : [name, value]));
  };
  for (; i < words.length; i++) {
    const { text } = words[i];
    if (text === "--") {
      names.push(...words.slice(i + 1));
      break;
    }
    if (isOption(words[i])) options.push(text);
    if (text.startsWith("--")) {
      const [name, value] = text.split(/=([^]*)/);
      if (long.test(name)) option(name, value);
      else if (keep(name)) kept.push(text);
    } else if (isOption(words[i])) {
      for (let k = 1; k < text.length; k++) {
        if (letters.includes(text[k])) {
          option(`-${text[k]}`, text.slice(k + 1));
          break;
        }
        if (keep(`-${text[k]}`)) kept.push(`-${text[k]}`);
      }
    } else names.push(words[i]);
  }
  return { names: hasPattern ? names : names.slice(1), kept, options };
}
// (with what a shell makes of them)
const allOf = (names, line) => names.flatMap(({ text, glob, brace }) => (brace ? withoutBraces(text) : [text]).flatMap((one) => (glob && /[*?[{]/.test(one) ? expand(one, line) ?? [beforeGlob(/^~?\//.test(one) ? one : `./${one}`)] : [one])));
function searches(rest, line, { name, isFed }) {
  if (rest.some(({ text }) => /^--(?:pre|hostname-bin)/.test(text))) return "makes the search start a program";
  const isRg = name === "rg";
  if (!isRg && name !== "rgrep" && !textsOf(rest).some((text) => /^-[a-zA-Z]*[rR]|^--(?:rec|der|di)|^-[a-zA-Z]*d/.test(text))) return "";
  const { names, kept, options: flags } = searchWords(rest, isRg ? RG_VALUES : GREP_VALUES, (option) => isRg && /^-[ugtTL.]$|^--(?:hidden|no-ig|unre|i?glob|type|follow|max-depth)/.test(option));
  // (without a folder it goes through the one it is in, but rg reads what comes from a pipe)
  if (line.isHome && !names.length && !(isRg && (isFed || flags.some((text) => /^--(?:files|type-list|version|help)$|^-[Vh]$/.test(text))))) return ALL_OF_HOME;
  const folders = names.every(({ sure }) => sure) && names.length ? allOf(names, line) : ["."];
  if (folders.length > MOST_WORDS) return TOO_MANY;
  if (isRg) {
    // (these show names or numbers only)
    if (flags.some((text) => /^-[nislcwFoq]*[lcq][nislcwFoq]*$|^--(?:files|files-with-matches|files-without-match|count|count-matches|quiet|type-list|version|help)$/.test(text)) || (isFed && !names.length)) return "";
    if (!programFile("rg")) return secretUnder(placesOf(folders, line), line);
    return line.places.map((place) => secretNamed("rg", ["--files", "--null", ...kept, "--", ...folders.map((folder) => folder.replace(/^~(?=\/|$)/, homedir()))], place, line)).find(Boolean) ?? "";
  }
  const patterns = (kind) => flags.filter((text) => text.startsWith(kind)).map((text) => text.slice(kind.length));
  // (which of the two wins depends on their order: then as if none of them were there)
  const isMixed = flags.some((text) => /^--in/.test(text)) && flags.some((text) => /^--ex(?!clude-dir=|t)/.test(text));
  const only = isMixed ? [] : patterns("--include=").map(patternOf);
  // (never more than grep leaves out itself: it knows no braces)
  const not = isMixed ? [] : patterns("--exclude=").filter((glob) => /^[\w.*-]+$/.test(glob)).map((glob) => new RegExp(`^${literal(glob).replaceAll("*", "[^]*")}$`, "u"));
  return secretUnder(placesOf(folders, line), line, (file) => (!only.length || only.some((one) => one.test(file))) && !not.some((one) => one.test(file)));
}
const placesOf = (folders, { places }) => folders.flatMap((folder) => places.map((place) => (isAbsolute(folder) || folder.startsWith("~") ? folder.replace(/^~/, homedir()) : join(place, folder))));
// (of two folders it shows every file)
const compares = (rest, line) => (rest.some(({ text }) => /^-\w*q|^--brief$/.test(text)) ? "" : secretUnder(placesOf(allOf(namesOf(rest), line), line), line));
const tells = (rest) => (rest.some(({ text }) => ASSIGNS.test(text)) || namesOf(rest).length ? "" : "shows the environment");
const archive = (rest, line, { name }) => (rest.some(({ text }) => /^--(?:to-c|chec|use-c|rsh|info-s|new-vol)|^-[a-zA-Z]*I|^-F/.test(text)) ? "makes tar start a program" : touches(rest.filter(({ text }) => !/\s/.test(text)), line) || unpacks(name, rest, line));
const makes = (rest, line, how) => {
  const install = rest.find(({ text }) => /^(?:un)?install/.test(text));
  if (install) return "installs for the whole computer";
  return namesOf(rest).map((word) => sends(word, "make")).find(Boolean) || leads(rest, line) || wrapped(rest, line, { ...how, strict: false });
};
const data = (rest) => (rest.some(({ text }) => /\b(?:drop|truncate|delete\s+from|flushall|flushdb|dropDatabase|remove\(|deleteMany)\b/i.test(text)) ? "can throw data away" : "");
const RULES = {
  rm: removes, rmdir: removes, unlink: removes, shred: removes, rimraf: removes, "del-cli": removes, del: removes, trash: removes, "trash-put": removes, srm: removes,
  cd: goesTo, chdir: goesTo, pushd: goesTo, popd: () => "goes to a folder that can't be read for sure",
  mv: moves, mkdir: writes("makes"), touch: writes("changes"), split: writes("writes"),
  cp: (rest, line) => touches(rest, line, "copies") || (hasOption(rest, /^-\w*n|^--(?:no-c|update=none)/) ? "" : puts(rest, line)),
  ln: (rest, line) => touches(rest, line, "links") || (hasOption(rest, /^-\w*f|^--f/) ? puts(rest, line) : ""),
  install: (rest, line) => touches(rest, line, "writes") || puts(rest, line),
  truncate: (rest, line) => touches(rest, line, "empties") || namesOf(rest).map((word) => replaces(word, line)).find(Boolean) || "",
  tee: (rest, line) => touches(rest, line, "writes") || (hasOption(rest, /^-\w*a|^--a/) ? "" : namesOf(rest).map((word) => replaces(word, line)).find(Boolean) ?? ""),
  chmod: (rest, line) => touches(rest, line, "changes") || (line.isHome && hasOption(rest, /^-\w*R|^--rec/) && namesOf(rest).slice(1).some((word) => replaces(word, line)) ? "changes who may use a whole folder of yours" : ""),
  patch: writes("changes"), unzip: archive, zip: archive, tar: archive, bsdtar: archive, "7z": archive, cpio: archive, gzip: archive, gunzip: archive, xz: archive,
  rsync(rest, line) {
    if (rest.some(({ text }) => (/:/.test(text) && !isOption({ text })) || /^--(?:del|rsh|rsync-p|remove)|^-[a-zA-Z]*e/.test(text))) return "reaches another computer or deletes";
    return touches(rest, line, "copies") || (hasOption(rest, /^--ignore-ex/) ? "" : replaces(namesOf(rest).at(-1), line));
  },
  git, npm, pnpm: npm, yarn: npm, bun: npm, pip, pip3: pip, "npm-run-all": runsAll, "run-s": runsAll, "run-p": runsAll,
  uv: (rest, line, how) => {
    const names = textsOf(namesOf(rest));
    if (names[0] === "pip") return rest.some(({ text }) => /^--(?:sys|bre|target|prefix)/.test(text)) ? "installs for the whole computer" : pip(rest.slice(rest.findIndex(({ text }) => text === "pip") + 1), line, { own: false, path: "./uv" });
    return rule(/^(?:tool|self|python|cache|auth)$/, "changes something for the whole computer")(rest, line, { ...how, runs: /^run$/, adds: /^add$/ });
  },
  cargo: (rest, line, how) => rule(/^(?:install|uninstall|yank|owner)$/, "changes something online or for the whole computer")(rest, line, { ...how, adds: /^add$/ }),
  go: (rest, line) => (rest[0]?.text === "env" && rest.some(({ text }) => /^-[wu]/.test(text)) ? "changes go's settings" : rest.some(({ text }) => /^-(?:exec|toolexec|vettool)/.test(text)) ? "makes go start another program" : rule(/^(?:install|telemetry)$/, "installs for the whole computer")(rest, line, { adds: /^get$/ })),
  gem: rule(/^(?!list$|env|search|info|which|help|build|contents|outdated)/, "changes something online or for the whole computer"),
  curl, wget, find: finds, awk, gawk: awk, mawk: awk, nawk: awk, sed, gsed: sed, diff: compares, grep: searches, egrep: searches, fgrep: searches, rgrep: searches, rg: searches,
  sort: (rest, line) => (rest.some(({ text }) => /^--co/.test(text)) ? "makes sort start a program" : outputs(rest, line)),
  export: tells, declare: tells, typeset: tells, readonly: tells, local: () => "",
  set: (rest) => (rest.length ? "" : "shows the environment"),
  compgen: (rest, line, how) => (rest.some(({ text }) => /^-\w*[ev]/.test(text)) ? "shows the environment" : wrapped(rest, line, { ...how, strict: false })),
  alias: (rest) => (rest.length ? "gives a command another name" : ""),
  source: (rest, line) => activates(rest, line), ".": (rest, line) => activates(rest, line),
  ps: (rest) => (showsEnvironment(textsOf(rest)) ? "shows the environment" : ""),
  fuser: (rest) => (rest.some(({ text }) => /^-\w*k/.test(text)) ? "stops programs" : ""),
  uniq: (rest, line) => second(rest, line, /^-[cdDiuz]*[fsw]$|^--(?:skip-fields|skip-chars|check-chars)$/),
  xxd: (rest, line) => second(rest, line, /^-(?:c|cols|g|groupsize|l|len|n|name|o|s|seek|R)$/) || outputs(rest, line),
  // (date -d 20240101 only tells about that day)
  date: (rest) => (rest.some(({ text }, i) => /^-u*s|^--s/.test(text) || (/^\d+(?:\.\d+)?$/.test(text) && !/^(?:-[uR]*[dr]|--date)$/.test(rest[i - 1]?.text ?? ""))) ? "changes the computer" : ""),
  hostname: (rest) => (namesOf(rest).length ? "changes the computer" : ""),
  less: (rest) => (rest.some(({ text }) => /^\+|^-\w*[kKoO]/.test(text)) ? "makes less do more than show" : ""),
  man: (rest) => (rest.some(({ text }) => /^-P|^--pager/.test(text)) ? "makes man start a program" : ""),
  make: makes, gmake: makes, just: makes, task: makes,
  psql: data, mysql: data, mariadb: data, sqlite3: data, "redis-cli": data, mongosh: data, mongo: data,
};
// uniq from to. valued: the options with a value behind them
function second(rest, line, valued) {
  const end = rest.findIndex(({ text }) => text === "--");
  const names = namesOf(rest.filter((_, i) => !((end < 0 || i < end) && valued.test(rest[i - 1]?.text ?? ""))));
  return touches(names.slice(1), line, "writes") || replaces(names[1], line);
}
function activates(rest, line) {
  const why = rest[0] ? runsFile(rest[0], line) : CANT_READ;
  if (!why && /\/bin\/activate$/.test(rest[0].text)) line.venv = true;
  return why;
}
// -o x, --output=x
function outputs(rest, line) {
  for (const [i, { text }] of rest.entries()) {
    const value = /^(?:-o|--out[\w-]*)$/.test(text) ? rest[i + 1] : /^-o./.test(text) ? { ...rest[i], text: text.slice(2) } : /^--out[\w-]*=/.test(text) ? { ...rest[i], text: text.slice(text.indexOf("=") + 1) } : null;
    const where = value && value.text !== "-" && !isOption(value) && !/^(?:sync|pipefail)$/.test(value.text) ? reach(value.text, line) : "";
    if (where) return `writes ${REACHED[where]}`;
    if (value && value.text !== "-" && !isOption(value) && line.isHome && line.places.some((folder) => existsSync(under(folder, value.text)) && !isFolder(under(folder, value.text))) && replaces(value, line)) return REPLACES;
  }
  return "";
}

const kindOf = (name) => (ALWAYS.has(name) ? "always" : Object.hasOwn(RULES, name) ? "rule" : SHELLS.has(name) ? "shell" : INTERPRETERS.test(name) ? "code" : WRAPPERS.has(name) ? "wrapper" : PLAIN.has(name) || KEYWORDS.has(name) ? "plain" : "");

// A program that starts the program in its words. strict: it is known to; else it may be one.
function wrapped(rest, line, how) {
  const { name } = how;
  if (rest.length > MOST_WORDS) return "is too long to read for sure";
  if (name === "env" && rest.some(({ text }) => /^-\w*C|^--c/.test(text))) return "goes to another folder";
  if (line.isHome && FEEDS.has(name)) return UNNAMED_IN_HOME;
  if (rest.some(({ text }) => SENDS.test(text))) return "may send something out";
  if (rest.some(({ text }) => /^(?:install|i|add)$/.test(text)) && rest.some(({ text }) => /^(?:-g|--global)$/.test(text)) || rest.some(({ text }) => /^--install$/.test(text))) return "installs for the whole computer";
  const fed = how.fed || FEEDS.has(name) || !how.strict;
  let isLooking = Boolean(how.strict);
  let mayBeValue = false;
  for (const [i, word] of rest.entries()) {
    const { text } = word;
    if (/\s/.test(text)) {
      for (const part of new Set([text, text.replace(/^-+\w/, ""), text.replace(/^-+[\w-]+=/, "")])) {
        const why = nested(part, line, { fed: FEEDS.has(name) });
        if (why) return why;
      }
    }
    if (isOption(word) || text === "-") {
      mayBeValue = !NO_VALUE.test(text);
      continue;
    }
    const isSignal = /^(?:-s|--signal)$/.test(rest[i - 1]?.text ?? "") && /^(?:SIG)?[A-Z]+\d?$|^\d+$/.test(text);
    if (isLooking) {
      if (isSignal || /^[\d.]+[smhd]?$/.test(text)) {
        mayBeValue = false;
        continue;
      }
      if (ASSIGNS.test(text) && isSure(word)) {
        const why = assigns(word, line);
        if (why) return why;
        continue;
      }
      const why = judge([...rest.slice(i), ...(FEEDS.has(name) ? [{ ...wordOf(UNKNOWN), sure: false }] : [])], line, { ...how, fed: how.fed || FEEDS.has(name), loose: false, own: false });
      if (why) return why;
      if (!mayBeValue) {
        if (kindOf(nameOf(word))) return "";
        isLooking = false;
      }
      mayBeValue = false;
    } else if (isSure(word) && kindOf(nameOf(word)) && kindOf(nameOf(word)) !== "plain") {
      const why = judge(rest.slice(i), line, { ...how, fed, loose: true, own: false });
      if (why) return why;
    }
  }
  return name === "env" && isLooking && !rest.some(({ text }) => /^--(?:help|version)$/.test(text)) ? "shows the environment" : "";
}

function assigns({ text, sure }, line) {
  const [, name, value] = ASSIGNS.exec(text);
  if (!OBEYED.test(name)) return "";
  if (/(?:PAGER|EDITOR|VISUAL)$/.test(name) && sure && /^(?:cat|less|true|:|)$/.test(value)) return "";
  return nested(value, line) || `sets ${quoted(name)}, which other programs obey`;
}

const SYSTEM_PROGRAMS = /^\/(?:usr|bin|sbin|opt|nix|snap|Library|Applications|System|home\/linuxbrew)\//;
const isSystems = (text) => SYSTEM_PROGRAMS.test(normalize(text));
// words: a command as it stands. how: { command, name, fed: words come behind these that aren't seen, isFed: from a pipe, loose }
function judge(words, line, how) {
  let at = 0;
  for (; at < words.length; at++) {
    const word = words[at];
    if (KEYWORDS.has(word.text)) continue;
    if (!ASSIGNS.test(word.text)) break;
    const why = assigns(word, line);
    if (why) return why;
  }
  const program = words[at];
  const rest = words.slice(at + 1);
  if (!program) return "";
  if (!isSure(program)) return how.loose ? "" : CANT_READ;
  const name = nameOf(program);
  if (how.loose && COMMON.has(name)) return "";
  // (git-push is git push)
  if (/^git-./.test(name) && !program.text.includes("/")) return git([wordOf(name.slice(4)), ...rest], line, how);
  const always = ALWAYS.get(name);
  if (always) {
    if ((/\//.test(program.text) && !isSystems(program.text)) || !rest.every(isSure) || !onlyTells(name, textsOf(rest), (path) => reach(path, line))) return `${quoted(name)} ${always}`;
    if (/gh|crontab/.test(name) || rest.some(({ text }) => text === "logs")) line.told.acts = true;
    return "";
  }
  if (/\//.test(program.text) && !isSystems(program.text)) {
    const where = reach(program.text, line, "runs");
    if (where) return `runs ${REACHED[where]}`;
  }
  const known = { ...how, name, path: program.text };
  for (const word of rest) {
    const why = word.sure && ASSIGNS.test(word.text) && /^(?:export|declare|typeset|local|readonly|env)$/.test(name) ? assigns(word, line) : "";
    if (why) return why;
  }
  if (Object.hasOwn(RULES, name)) return RULES[name](rest, line, known);
  if (SHELLS.has(name)) return shell(rest, line, known);
  if (INTERPRETERS.test(name)) return interpreter(rest, line, known);
  if (name === "command" && /^-[vV]+$/.test(rest[0]?.text ?? "")) return "";
  if (WRAPPERS.has(name)) return wrapped(rest, line, { ...known, strict: true });
  if (PLAIN.has(name)) return outputs(rest, line);
  if (/^npm-|^yarn-/.test(name)) return CANT_READ;
  if (/\//.test(program.text)) willRun(program, line);
  line.others = true;
  return outputs(rest, line) || wrapped(rest, line, { ...known, strict: false });
}

/* ── what only looks: no question, and no check ── */
// (settings of another repository can make even a git status start a program)
const isOwnRepository = ({ root, places }) => places.every((folder) => {
  if (!isWithin(root, folder)) return false;
  for (let at = folder; at !== root; at = dirname(at)) if (existsSync(join(at, ".git"))) return false;
  return true;
});
const NOT_FOR_ALL = ["/proc", "/sys", "/dev", "/run", "/var/run", "/root", "/etc/shadow", "/etc/gshadow", "/etc/sudoers", "/etc/sudoers.d"];
function isPrivate({ text, glob }, line) {
  if (DEVICES.has(text)) return false;
  return [text, text.replace(/^-+\w/, ""), ...text.split(/[=:,@]/)].some((part) => part && line.places.some((folder) => {
    let place;
    try { place = locate(line.root, isAbsolute(part) || part.startsWith("~") ? part : join(folder, part)); } catch { return true; }
    const { real, full, outside } = place;
    if (outside && (glob || isWithin(real, homeFolder()))) return true;
    return [real, full].some((one) => NOT_FOR_ALL.some((private_) => isWithin(private_, one)) || (homePlace(one) !== "" && (outside || line.isHome)));
  }));
}
const hasNoOptions = (folder) => {
  try { return !readdirSync(folder).some((name) => name.startsWith("-")); } catch { return true; }
};
function isLook({ words, redirects }, line, fed) {
  const [program, ...rest] = words;
  if (!program || fed || !isSure(program) || ASSIGNS.test(program.text)) return false;
  if (!redirects.every(({ op, word }) => !op.includes("!") && (word.text === "/dev/null" || (op === "<" && isSure(word) && !isPrivate(word, line))))) return false;
  const name = nameOf(program);
  // (judge has seen that this one only tells something)
  if (mayTell(name)) return true;
  if (/\//.test(program.text) && !/^\/(?:usr\/)?bin\/[\w[]+$/.test(program.text)) return false;
  if (!rest.every((word) => word.sure && !word.brace && !word.text.includes(UNKNOWN))) return false;
  // (a file may be called --compress-program=x)
  if (rest.some(({ text, glob }) => glob && /^[*?[]/.test(text)) && !line.places.every(hasNoOptions)) return false;
  return onlyShows(name, textsOf(rest), () => isOwnRepository(line)) && (isTextOnly(name) || !rest.some((word) => !isDivider(name, word.text) && isPrivate(word, line)));
}

/* ── the whole line ── */
const MOST_TOLD = 3;
const STARTS_LEPTOS = /(?:^|[\s;&|(`])(?:\S*\/bin\/)?leptos(?=[\s;&|)`]|$)/;
const WORST = new Set([...ALWAYS.keys(), "rm", "rmdir", "rimraf", "shred", "unlink"].filter((name) => !COMMON.has(name) && name !== "leptos"));
const GIT_WORST = /^(?:push|clean|rebase|restore|checkout|filter-branch|filter-repo)$/;
// For what can't be read for sure: a dangerous word anywhere is enough.
function worstWord(command) {
  const flat = lower(command.replace(/\\\n/g, "").replace(/["'\\]/g, ""));
  // (as a part of a path it is a folder)
  if (STARTS_LEPTOS.test(flat)) return "leptos";
  const words = flat.split(/[^\w.-]+/);
  return words.find((word) => WORST.has(word) || SENDS.test(word)) ?? (words.includes("git") ? words.find((word) => GIT_WORST.test(word)) : undefined);
}

function nested(command, line, how = {}) {
  if (line.depth >= MOST_NESTED) return CANT_READ;
  const inner = { ...line, depth: line.depth + 1, places: [...line.places], runsFile: false, others: false, fetches: false };
  const why = reads(command, inner, how);
  line.runsFile ||= inner.runsFile;
  line.fetches ||= inner.fetches;
  line.others ||= inner.others;
  return why;
}

function reads(command, line, { fed = false } = {}) {
  const { commands, unsure, hidden, variables } = readLine(command, { HOME: homedir(), PWD: line.root });
  if (hidden) return CANT_READ;
  if (!commands.some(({ words }) => words.length)) line.told.acts = true;
  for (const name of variables) if (SECRET_NAME.test(name)) return `uses ${quoted(name)}, which may be a password or key`;
  if (unsure) {
    line.told.acts = true;
    const word = worstWord(command);
    if (word) return `can't be read for sure and has ${quoted(word)} in it`;
  }
  let count = 0;
  for (const { words } of commands) if ((count += words.length) > MOST_WORDS) return "is too long to read for sure";
  // (first all folders it may go to: a loop comes back to what stands before)
  for (const { words } of commands) {
    const at = words.findIndex(({ text }) => !KEYWORDS.has(text));
    if (["cd", "pushd", "chdir"].includes(words[at]?.text)) {
      const why = goesTo(words.slice(at + 1), line);
      if (why) return why;
    }
  }
  let isWriting = false;
  const wrongIn = (one, i) => {
    const { words, redirects, line: pipeline, inTest } = one;
    const before = commands.slice(0, i).filter((other) => other.line === pipeline);
    const isSearch = /^(?:[ef]?grep|rg|rgrep)$/.test(words[0]?.text ?? "") && !words.some(({ text }) => /^-\w*[ef]|^--(?:reg|file)/.test(text));
    const pattern = isSearch ? words.slice(1).find((word) => !isOption(word)) : null;
    for (const [k, word] of [...words, ...redirects.map((redirect) => redirect.word)].entries()) {
      // (~name, ~+ and ~-: only a shell knows which folder that is)
      if (word !== pattern && /^~[\w.+-]\S*$/.test(word.text)) return "uses a folder that can't be read for sure";
      const secret = word === pattern || (line.isScript && isEnvFile(words, k)) ? "" : secretIn(word, line);
      if (secret) return secret === "environ" ? "shows the environment" : maySecret(secret);
      const own = line.isHome && word !== pattern ? inHome(word, words[0] ? nameOf(words[0]) : "", line) : "";
      if (own) return own;
    }
    for (const { op, word } of redirects) {
      if (op === "<" || op === "<&") {
        if (/^\/dev\/(?:tcp|udp)/.test(word.text)) return "reaches another computer";
        continue;
      }
      isWriting = true;
      const where = word.glob || word.brace ? "unknown" : reach(word.text, line);
      if (where) return `writes ${REACHED[where]}`;
      if (line.isHome && !op.includes(">>") && !DEVICES.has(word.text) && !isAll(line.places, (folder) => isFresh(realOf(word.text, line, folder)))) return REPLACES;
    }
    if (inTest && words[0] && !isSure(words[0])) {
      line.told.acts = true;
      return worstWord(command) ? CANT_READ : "";
    }
    if (line.isHome && takesFound(words, commands)) return UNNAMED_IN_HOME;
    const isFed = before.length > 0 || redirects.some(({ op }) => op === "<");
    const why = judge(words, line, { command: one, isFed, fed });
    if (why) return why;
    const name = words[0] ? nameOf(words.find(({ text }) => !KEYWORDS.has(text) && !ASSIGNS.test(text)) ?? words[0]) : "";
    if (/^(?:tee|cp|mv|curl|wget)$/.test(name)) isWriting = true;
    if (!isLook(one, line, fed)) line.told.acts = true;
    if (before.some(({ words: [first] }) => first && /^(?:curl|wget)$/.test(nameOf(first))) && !FILTERS.has(name) && !readsOnly(name, words)) return `gives what it fetches to ${quoted(name)}`;
    return "";
  };
  // (all of them: a yes to the first is a yes to the whole line)
  const wrong = [...new Set(commands.map(wrongIn).filter(Boolean))];
  if (wrong.length) return wrong.length > MOST_TOLD ? `${wrong.slice(0, MOST_TOLD).join("; ")}; and ${wrong.length - MOST_TOLD} more` : wrong.join("; ");
  if (line.fetches && (line.runsFile || line.others)) return "fetches something and runs a program";
  if (line.runsFile && isWriting) {
    const word = worstWord(command);
    if (word) return `writes and runs a file, with ${quoted(word)} in it`;
  }
  return "";
}

const tidy = (why) => why.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, "").slice(0, 280);
/* → { why: the user has to see this command first, or "", looks: it changes nothing, unseen: it runs a script that isn't known here, or obeys another repository,
   files: those it runs, packages: what it installs by name } */
export function dangerIn(command, root) {
  const told = { why: "", acts: false, isOldTemp: false, unseen: false, files: new Set(), packages: new Set(), scripts: new Set() };
  if (command.includes(UNKNOWN) || command.length > LONGEST) return { ...told, why: "is too long or too odd to read for sure" };
  const { base } = locate(root, ".");
  const line = { root: base, isHome: base === homeFolder(), places: [base], depth: 0, looked: { count: 0 }, dots: /dotglob|globdots|glob_dots/i.test(command), venv: Boolean(process.env.VIRTUAL_ENV), runsFile: false, others: false, fetches: false, isScript: false, told };
  try {
    told.why = tidy(reads(command, line)) || (told.isOldTemp && told.acts ? "works in a temporary folder that was there already" : "");
  } catch {
    told.why = "can't be read for sure";
  }
  return { ...told, looks: !told.why && !told.acts };
}
