import { readdirSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { hasGlob } from "./kit.js";
import { locate } from "./code-paths.js";

/* What "always" may cover for a shell command. Only the programs here, with only these options, are allowed as a
   group ("npm test", "git status", "ls"); for anything else it is that exact command. Those with looks only read
   what they are given, so inside the project they need no question. (Not git: a project's own settings can make
   even git status start a program. Not rg and diff: in a folder they would show files with secrets.) */
const GIT = /^(?:-\d+|-[aAbpsuwzvnmqMC]+|-U\d+|--(?:stat|shortstat|numstat|name-only|name-status|oneline|graph|all|cached|staged|short|porcelain(?:=v\d)?|branch|decorate|patch|no-patch|no-color|color=never|follow|reverse|no-edit|no-verify|message|others|modified|exclude-standard|show-toplevel|abbrev-ref|abbrev-commit|word-diff|ignore-all-space|tags|always|(?:max-count|since|until|author|grep|pretty|format|unified|message|diff-filter)=.*))$/;
const PACKAGES = { first: ["test", "t", "run"], options: /^(?:-s|--silent|--if-present|--workspaces|--workspace=[\w@/.-]+)$/ };
const NO_FILES = /^-[cdui]+$/;
const TAME = {
  ls: { looks: true, options: /^-/ }, pwd: { looks: true, options: /^-/ }, which: { looks: true, options: /^-a$/ }, whoami: { looks: true }, uname: { looks: true, options: /^-/ }, basename: { looks: true }, dirname: { looks: true },
  echo: { looks: true, texts: true, options: /^-/ }, true: { looks: true }, date: { looks: true, options: /^-u$/ }, stat: { looks: true, options: /^-/ },
  du: { looks: true, options: /^(?:-[shackmd\d]+|--max-depth=\d+)$/ }, df: { options: /^-[hTi]+$/ },
  cat: { looks: true, options: /^-[nbsAETv]+$/ }, head: { looks: true, options: /^-(?:[nc]?\d*|q|v)$/ }, tail: { looks: true, options: /^-(?:[nc]?\d*|q|v)$/ }, wc: { looks: true, options: /^-[lwcmL]+$/ }, nl: { looks: true, options: /^-ba$/ },
  sort: { looks: true, options: /^-(?:[nrufbhV]+|k\d[\d,.nr]*)$/ }, uniq: { looks: true, options: NO_FILES, first: NO_FILES }, sed: { looks: true, first: /^-n$/, script: /^\d+(?:,(?:\+?\d+|\$))?p$/ },
  cut: { looks: true, options: /^-[dfcb].*$/ }, diff: { options: /^-(?:[uNbwBiq]+|U\d+)$/ }, cmp: { looks: true, options: /^-[sl]$/ },
  grep: { looks: true, pattern: true, options: /^-(?:[nilcvwxoqsEFHhIe]+|[ABCm]\d*)$/ }, rg: { options: /^-(?:[nilcvwxoqFSNe]+|[ABCm]\d*|t\w+)$/ },
  find: { looks: true, options: /^-(?:name|iname|path|type|maxdepth|mindepth|not|o|size|newer|mtime|mmin|empty)$/, patterns: /^-(?:i?name|path)$/ },
  tr: { looks: true, texts: true, options: /^-[cds]+$/ }, printf: { looks: true, texts: true }, seq: { looks: true }, sleep: { looks: true }, command: { looks: true, first: /^-v$/, texts: true },
  node: { looks: true, first: /^(?:-v|--version)$/ }, python3: { looks: true, first: /^(?:-V|--version)$/ },
  git: { first: ["status", "diff", "log", "show", "blame", "ls-files", "rev-parse", "describe", "add", "commit"], options: GIT },
  npm: PACKAGES, pnpm: PACKAGES, yarn: PACKAGES, bun: { first: ["test"] },
  cargo: { first: ["build", "test", "check", "clippy", "fmt", "doc"], options: /^(?:-[qvp]+|--(?:release|all|workspace|all-targets|all-features|quiet|verbose|lib|bins|no-run|package|check|locked|offline|nocapture)?)$/ },
  go: { first: ["build", "test", "vet"], options: /^-(?:v|race|short|cover|count=\d+|run(?:=.*)?|bench(?:=.*)?|timeout(?:=\w+)?)$/ },
  pytest: { options: /^(?:-[vqxsl]+|-k|-m|--tb=\w+|--lf|--ff|--maxfail=\d+)$/ },
  tsc: { options: /^(?:--noEmit|-b|--build|--pretty)$/ }, eslint: { options: /^(?:--quiet|--fix|--max-warnings(?:=\d+)?)$/ }, make: { first: /^[a-z][\w-]*$/i, options: /^-j\d*$/ },
};

const TO_NOWHERE = /(?:[12]?>{1,2}[ \t]*\/dev\/null|&>[ \t]*\/dev\/null|2>&1)(?=[ \t;|\n]|&&|$)/y;
const NEXT = /&&|\|\||[;|\n]/y;
// ($? and PIPESTATUS are only ever a number)
const WORD = /'([^'\n]*)'|"((?:[^"$`\\!\n]|\$\?|\$\{PIPESTATUS\[\d\]\})*)"|((?:[^ \t\r\n;&|`$(){}<>\\!#"']|\$\?)+)/y;
const SPACE = /[ \t]+/y;
// → the simple commands of a line (joined by && || ; | or a new line), each as its words, or null when a shell
// would make something else of it than these words. A word with a * or ? in it is { glob }.
function commandsIn(line) {
  const commands = [[]];
  let at = 0;
  const take = (pattern) => {
    pattern.lastIndex = at;
    const found = pattern.exec(line);
    if (found) at = pattern.lastIndex;
    return found;
  };
  while (at < line.length) {
    if (take(SPACE) || take(TO_NOWHERE)) continue;
    const next = take(NEXT);
    if (next) {
      if (!commands.at(-1).length || line[at] === "&" || line[at] === "|") return null;
      commands.push([]);
      if (!/[;\n]/.test(next[0]) && !line.slice(at).trim()) return null;
      continue;
    }
    let word = "";
    const parts = [];
    for (let part; (part = take(WORD));) {
      parts.push(part);
      word += part[1] ?? part[2] ?? part[3];
    }
    if (!parts.length) return null;
    const open = parts.filter((part) => part[3] !== undefined && hasGlob(part[3].replaceAll("$?", "")));
    if (open.length && parts.length > 1) return null;
    commands.at(-1).push(open.length ? { glob: word } : word);
  }
  if (!commands.at(-1).length) commands.pop();
  return commands.length ? commands : null;
}

const PATH_PARTS = /[=:,]/;
// places: the folders it may be in by then
function leavesProject(word, root, places) {
  return [word, word.replace(/^-+\w?/, ""), ...word.split(PATH_PARTS)].filter(Boolean).some((part) => {
    if (part.startsWith("~")) return true;
    return places.some((folder) => {
      const place = locate(root, isAbsolute(part) ? part : join(folder, part));
      return place.outside || place.secret || place.steers;
    });
  });
}

const GLOB = /^((?:[\w@+-][\w.@+-]*\/|\.\/)*)([\w@+*?-][\w.@+*?-]*)$/;
const MOST_MATCHES = 1000;
const MOST_STARS = 4;
// The files a shell makes of src/*.js, or null when that can't be said for sure.
function matchesOf(glob, root, places) {
  const [, folder, last] = GLOB.exec(glob) ?? [];
  if (last === undefined || last.split("*").length > MOST_STARS + 1) return null;
  const pattern = new RegExp(`^${last.replace(/[.+]/g, "\\$&").replaceAll("*", ".*").replaceAll("?", ".")}$`, "su");
  const found = new Set();
  for (const place of places) {
    const { real, outside } = locate(root, join(place, folder));
    if (outside) return null;
    let names = [];
    try { names = readdirSync(real); } catch {}
    for (const name of names) if (!name.startsWith(".") && pattern.test(name)) found.add(folder + name);
  }
  if (found.size > MOST_MATCHES || [...found].some((name) => name.startsWith("-"))) return null;
  return found.size ? [...found] : [glob];
}

// → { name, looks }, or null when only this exact command can be allowed
function judge(words, root, places) {
  if (words[0] === "git" && words[1] === "--no-pager") words.splice(1, 1);
  const [program, ...rest] = words;
  // (zsh works out what stands for a number, also a command in it)
  if (program === "printf" && rest.some((word) => /[$`]/.test(word.glob ?? word))) return null;
  if (program === "cd") {
    if (rest.length !== 1 || !rest[0] || rest[0].startsWith("-") || leavesProject(rest[0], root, places)) return null;
    places.push(...places.map((folder) => locate(root, isAbsolute(rest[0]) ? rest[0] : join(folder, rest[0])).real));
    return { looks: true };
  }
  const tame = Object.hasOwn(TAME, program) ? TAME[program] : null;
  if (!tame) return null;
  const name = [program];
  if (tame.first === NO_FILES) {
    if (!rest.every((word) => NO_FILES.test(word))) return null;
  } else if (tame.script) {
    if (!tame.first.test(rest.shift() ?? "") || !tame.script.test(rest.shift() ?? "") || rest.some((word) => word.startsWith("-"))) return null;
  } else if (tame.first) {
    const known = Array.isArray(tame.first) ? tame.first.includes(rest[0]) : tame.first.test(rest[0] ?? "");
    if (!known) return null;
    name.push(rest.shift());
    if (tame === PACKAGES && name[1] === "run") {
      if (!/^[\w:.-]+$/.test(rest[0] ?? "") || rest[0].startsWith("-")) return null;
      name.push(rest.shift());
    }
  }
  if (program === "make" && rest.some((word) => !word.startsWith("-"))) return null;
  let onlyNames = false;
  // (what grep looks for is not a file, unless an -e says what that is)
  let isPattern = Boolean(tame.pattern) && !rest.some((word) => /^-\w*e/.test(word));
  // (what comes after find's -name is no option, whatever it looks like)
  let isValue = false;
  for (const word of rest) {
    if (isValue) {
      isValue = false;
      continue;
    }
    isValue = Boolean(tame.patterns?.test(word));
    if (word === "--" && !onlyNames) {
      // (find goes on reading its -delete after it)
      if (tame.patterns) return null;
      onlyNames = true;
      continue;
    }
    const isOption = word.startsWith("-") && word !== "-" && !onlyNames;
    if (word.startsWith("-") && word !== "-" && (tame === PACKAGES && onlyNames ? true : isOption && !tame.options?.test(word))) return null;
    if (isPattern && !isOption) isPattern = false;
    else if (!tame.texts && leavesProject(word, root, places)) return null;
  }
  return { name: name.join(" "), looks: Boolean(tame.looks) };
}

// → { looks, keys, covers }: whether it only reads in the project, what "always" stands for, and how to say it
export function commandKey(command, root) {
  const exact = { looks: false, keys: [`run: ${command}`], covers: "this exact command" };
  try {
    const commands = commandsIn(command);
    if (!commands) return exact;
    const places = [root];
    const judged = [];
    for (const words of commands) {
      const all = places.length > 16 ? [null] : words.flatMap((word) => (word.glob ? matchesOf(word.glob, root, places) : [word]));
      const one = all.includes(null) || words[0].glob ? null : judge(all, root, places);
      if (!one) return exact;
      judged.push(one);
    }
    const looks = judged.every((one) => one.looks);
    const names = [...new Set(judged.filter((one) => one.name && (looks || !one.looks)).map(({ name }) => name))];
    if (!names.length) return { ...exact, looks };
    return { looks, keys: names.map((name) => `run any: ${name}`), covers: `every ${names.map((name) => `"${name}"`).join(" and ")} command` };
  } catch {
    return exact;
  }
}
