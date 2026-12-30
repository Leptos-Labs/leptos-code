/* Which commands only look? For auto mode (cli/auto-rules.js). Every option that may be used is named here: with any other
   one a command is no longer known to only look, and then it is checked like the rest. */
const set = (names) => new Set(names.trim().split(/\s+/));

/* flags: letters without a value, valued: letters with one, close: letters whose value can only be attached,
   long: the long ones, with a = when they need a value (it has to be attached: what stands apart may be read as an
   option by one of the two), names: how what is no option has to look */
const own = (flags, valued = "", long = "", more = {}) => ({ flags, valued, long: set(long), close: "", ...more });
const SUMS = own("bctwz", "a", "check binary text tag zero quiet status warn algorithm=");
const GREP = own("cEFGhHiIlLnoPqrRsTvVwxyZabuU", "ABCme", `after-context= before-context= context= max-count= regexp= color colour count extended-regexp fixed-strings perl-regexp basic-regexp ignore-case no-ignore-case files-with-matches
  files-without-match line-number only-matching quiet silent recursive dereference-recursive invert-match word-regexp line-regexp no-messages no-filename with-filename include= exclude= exclude-dir= null text binary-files= byte-offset line-buffered initial-tab`, { number: true });
const TEXT = { isText: true };
const LOOKS = {
  ":": TEXT, "[": TEXT, "[[": TEXT, test: TEXT, true: TEXT, false: TEXT, echo: TEXT, printf: TEXT, seq: TEXT, sleep: TEXT, tr: TEXT,
  cat: own("AbeEnstTuv", "", "number number-nonblank show-all show-ends show-tabs squeeze-blank"),
  head: own("qvz", "nc", "lines= bytes= quiet verbose", { number: true }), tail: own("qvzfF", "nc", "lines= bytes= quiet verbose follow retry", { number: true }),
  ls: own("1aAbBcCdfFgGhHiklLmnNopqQrRsStuUvxXZ", "", "all almost-all color directory full-time group-directories-first human-readable inode no-group recursive reverse size sort= time time-style= classify file-type si numeric-uid-gid"),
  tree: own("adfilpsughDFqNQrtvcnACSxJX", "LPI", "dirsfirst noreport gitignore prune matchdirs ignore-case du si"),
  wc: own("clmwL", "", "bytes chars lines words max-line-length"), cut: own("snz", "bcdf", "bytes= characters= delimiter= fields= only-delimited complement output-delimiter=", { isDivider: true }),
  cmp: own("bls", "n", "silent quiet verbose print-bytes bytes="), comm: own("123z", "", "check-order nocheck-order output-delimiter= total"), paste: own("sz", "", "serial"), nl: own("p", "bfhilnsvw", "body-numbering="), tac: own("br"), rev: own(""), fold: own("bs", "w", "width= spaces"), fmt: own("cstu", "w", "width="),
  jq: own("rcnseSCMajR", "", "raw-output compact-output null-input slurp exit-status sort-keys color-output monochrome-output ascii-output join-output raw-input tab"),
  pwd: own("LP"), which: own("a"), type: own("atpPf"), whereis: own("bms"), whoami: own(""), id: own("unGgr", "", "user name groups group real"), uname: own("asnrvmpio", "", "all kernel-name kernel-release machine operating-system"),
  basename: own("az", "s"), dirname: own("z"), realpath: own("emLPqsz", "", "relative-to= relative-base= canonicalize-existing canonicalize-missing no-symlinks"), readlink: own("femnqsvz", "", "canonicalize canonicalize-existing canonicalize-missing"),
  stat: own("Lftx", "c", "format= printf= terse dereference file-system"), file: own("bhiLkNnr0", "", "brief mime mime-type mime-encoding dereference keep-going"),
  du: own("0abcDhHklLmPsSx", "dBt", "max-depth= apparent-size total summarize human-readable exclude= threshold= all bytes= si one-file-system separate-dirs time"), df: own("aHhiklPT", "Btx", "human-readable inodes local output= print-type total type= exclude-type= all si"),
  od: own("abcdfilosxv", "AjNt", "address-radix= format= skip-bytes= read-bytes= output-duplicates"), hexdump: own("bcCdovx", "ens"),
  md5sum: SUMS, sha1sum: SUMS, sha256sum: SUMS, sha512sum: SUMS, shasum: SUMS, cksum: SUMS, base64: own("dD", "w", "decode wrap="),
  pgrep: own("aflivxnoc", "uUPtgGd", "full list-name list-full newest oldest count exact"), pidof: own("sx"), lsof: own("nPtlaUVR", "pucd", "", { close: "i" }),
  free: own("bkmghtwlv", "", "human total mega giga wide"), uptime: own("ps"), nproc: own("", "", "all"), arch: own(""), lscpu: own("", "", "json"), lspci: own("vknmtDb", "sd"), lsusb: own("tv", "sd"), lsblk: own("abdDfilmnpOrstTSJP", "oIe", "output= json fs all nodeps paths noheadings"),
  grep: GREP, egrep: GREP, fgrep: GREP,
  rg: own("cFhHiIlLnNopPqsSuUvVwx0a.", "ABCmegtTjMEdr", `after-context= before-context= context= max-count= regexp= color colors= count count-matches fixed-strings hidden ignore-case case-sensitive smart-case files files-with-matches files-without-match line-number no-line-number
    heading no-heading only-matching pcre2 quiet invert-match word-regexp line-regexp multiline multiline-dotall no-ignore no-ignore-vcs no-messages no-filename with-filename glob= iglob= type= type-not= type-list max-depth= max-columns= max-filesize= sort= sortr= stats json trim vimgrep text replace= follow column null no-config`),
  diff: own("abBcdeiNnpqrsTtuwy", "UCWxI", "brief unified context= recursive side-by-side ignore-all-space ignore-space-change ignore-blank-lines ignore-case suppress-common-lines color new-file text exclude= width= minimal report-identical-files strip-trailing-cr"),
  cd: own("LP"), date: { ...own("uR", "d", "utc universal iso-8601 rfc-3339= rfc-email date", { close: "I" }), names: /^\+/ },
  sort: own("bdfghiMnrRsuVzcC", "kt", "numeric-sort reverse unique key= field-separator= human-numeric-sort version-sort ignore-case general-numeric-sort month-sort stable zero-terminated check"),
};
const FIND = set(`-name -iname -path -ipath -wholename -iwholename -regex -iregex -regextype -type -xtype -maxdepth -mindepth -not -a -o -and -or -size -newer -newermt -mtime -mmin -atime -amin -ctime -cmin -empty -print -print0 -printf -prune -quit -user -group
  -perm -links -L -H -P -follow -mount -xdev -daystart -depth -executable -readable -writable -samefile -lname -ls -true -false -nouser -nogroup -inum`);
const JQ_TELLS = /\benv\b|\$\s*ENV|\binput_filename\b|\b(?:import|include)\b/;
const PS = /^(?:-?[aAdfFHjlLTuwxM]+|-[aAdefFHjlLTwM]+|-[eaAL]*[opCqtg]|--(?:forest|no-headers?|headers?|cumulative|sort=[\w,+%-]+|ppid=\d+|pid=\d+)|[\w,=%.@:+][\w,=%.@:+-]*)$/;
const PS_VALUED = /^-[a-zA-Z]*[opCqtgGuU]$|^[a-zA-Z]*o$|^--(?:format|pid|ppid|user|group|tty|sort|sid|quick-pid)$/i;
// ("e" without a - shows what each program has in its environment; -auxe is read like that too)
export const showsEnvironment = (rest) => rest.some((text, i) => text.length > 300 || /environ/i.test(text) || (!PS_VALUED.test(rest[i - 1] ?? "") && /^[a-zA-Z]*e[a-zA-Z]*$|^-[a-zA-Z]*u[a-zA-Z]*e/.test(text)));
const GIT_LOOKS = set("status log show diff blame rev-parse ls-files ls-tree describe shortlog merge-base rev-list for-each-ref");
const GIT = /^(?:-\d+|-[aAbcpsuwzvnmqMCLRrtBDGSi]+|-[GSL].+|-U\d+|--|--(?:stat|shortstat|numstat|name-only|name-status|oneline|graph|all|cached|staged|short|porcelain(?:=v\d)?|branch|branches|remotes|decorate|patch|no-patch|raw|summary|no-color|color|follow|reverse|others|modified|deleted|untracked|exclude-standard|show-toplevel|show-current|show-prefix|git-dir|is-inside-work-tree|abbrev-ref|abbrev-commit|abbrev|word-diff|ignore-all-space|ignore-space-change|ignored|tags|always|long|dirty|count|merges|no-merges|first-parent|left-right|cherry-pick|find-renames|check|verify|quiet|full-index|no-renames|no-ext-diff|no-textconv|full-name|error-unmatch|date-order|topo-order|pickaxe-regex|pretty|contains|merged|untracked-files|heads|exact-match|fork-point|is-ancestor|show-stash|ahead-behind|relative)(?:=[^]*)?|--(?:max-count|since|until|after|before|author|committer|grep|format|unified|diff-filter|date|sort|points-at|skip|match|stat-width)=[^]*)$/;

function hasOnly(rest, { flags, valued, close, long, number, names = null }) {
  for (let i = 0; i < rest.length; i++) {
    const text = rest[i];
    if (text === "--") return !names || rest.slice(i + 1).every((one) => names.test(one));
    if (!text.startsWith("-") || text === "-") {
      if (names && !names.test(text)) return false;
      continue;
    }
    if (number && /^-\d+$/.test(text)) continue;
    if (text.startsWith("--")) {
      const [option, value] = text.slice(2).split(/=([^]*)/);
      if (!long.has(value === undefined ? option : `${option}=`) && !(value !== undefined && long.has(option))) return false;
      continue;
    }
    for (let k = 1; k < text.length; k++) {
      if (flags.includes(text[k])) continue;
      if (close.includes(text[k])) break;
      if (!valued.includes(text[k])) return false;
      // (what looks like an option may be one after all, for another make of this program)
      if (k === text.length - 1 && rest[i + 1] !== undefined && /^-./.test(rest[++i]) && !/^-\d+$/.test(rest[i])) return false;
      break;
    }
  }
  return true;
}
// name: the program, rest: its words, as texts. isOwnRepository: git's settings there are the project's own
export function onlyShows(name, rest, isOwnRepository) {
  if (name === "find") return rest.every((text) => !text.startsWith("-") || FIND.has(text) || /^-\d/.test(text));
  if (name === "ps") return !showsEnvironment(rest) && rest.every((text) => PS.test(text));
  if (name === "git") {
    const [sub, ...after] = rest.slice(/^(?:--no-pager|-P)$/.test(rest[0]) ? 1 : 0);
    return isOwnRepository() && GIT_LOOKS.has(sub) && after.every((text) => !text.startsWith("-") || GIT.test(text));
  }
  if (!Object.hasOwn(LOOKS, name)) return false;
  if (LOOKS[name].isText) return name !== "printf" || !rest[0]?.startsWith("-");
  if (name === "jq" && rest.some((text) => JQ_TELLS.test(text))) return false;
  return hasOnly(rest, LOOKS[name]);
}
// (they do nothing with files)
export const isTextOnly = (name) => Boolean(LOOKS[name]?.isText) && !/^(?:\[\[?|test)$/.test(name);
export const isDivider = (name, text) => Boolean(LOOKS[name]?.isDivider) && /^-d.$/.test(text);

/* ── programs that can do harm too, when all they do is tell how things are ── */
const VALUE = "(?:=[^]*)?";
const DOCKER = {
  looks: /^(?:ps|images|version|info|logs|stats|top|port|history|(?:image|container|volume|network|context) ls|system df)$/, early: /^$/,
  options: new RegExp(`^(?:-[aqlstf]+|-n\\d*|--(?:all|quiet|latest|size|no-trunc|format|filter|last|tail|since|until|timestamps|follow|no-stream|digests|human)${VALUE})$`),
};
const COMPOSE = {
  looks: /^(?:ps|logs|images|top|version|port|ls)$/, early: /^$/, valued: /^(?:-f|--file|-p|--project-name|--profile)$/,
  options: new RegExp(`^(?:-[aqtf]+|-n\\d*|--(?:all|quiet|format|filter|services|status|tail|since|until|timestamps|follow|no-color|no-log-prefix|no-trunc|short|orphans)${VALUE})$`),
};
const SYSTEMD = /^(?:--(?:user|system|no-pager|full|all|plain|no-legend|failed|quiet|value|(?:lines|type|state|output)(?:=[\w,.-]*)?)|-[laqnto]+\d*)$/;
// (in front of what it does: there a value that stands apart would be taken for that)
const SYSTEMD_FIRST = /^(?:--(?:user|system|no-pager|full|all|plain|no-legend|failed|quiet|value|(?:lines|type|state|output)=[\w,.-]*)|-[laq]+|-[nto]\w+)$/;
const PLAIN_OPTION = /^(?:--(?:installed|upgradable|upgradeable|available|all|all-versions|versions|user|system|app|runtime|formula|cask|quiet|names-only|json|short|no-pager|(?:columns|output)=[\w,-]+)|-[aqn])$/;
// (never a file, a folder or an address: some would run or fetch what is in there)
const PACKAGE = /^[\w@][\w.+@:*-]*$/;
const state = (looks, options = PLAIN_OPTION, more = { names: PACKAGE }) => ({ looks: new RegExp(`^(?:${looks})$`), early: /^$/, options, ...more });
const STATE = {
  docker: DOCKER, podman: DOCKER, nerdctl: DOCKER, "docker-compose": COMPOSE, "podman-compose": COMPOSE,
  systemctl: state("status|is-active|is-enabled|is-failed|list-units|list-unit-files|list-timers|list-sockets|list-dependencies|list-jobs|", SYSTEMD, { early: SYSTEMD_FIRST }),
  timedatectl: state("status|", SYSTEMD), hostnamectl: state("status|", SYSTEMD), loginctl: state("list-sessions|", SYSTEMD),
  // (these go to the check: what others wrote online is in there)
  gh: state("(?:pr|issue|run|release|repo|workflow|label|cache) (?:view|list|status|checks|diff)|search \\w+|status", /^(?!-\w*w|--web)/, {}),
  apt: state("list|show|search|policy|depends"), dnf: state("list|info|search|provides|check-update|repolist"), yum: state("list|info|search|provides|check-update|repolist"),
  flatpak: state("list|info|search|remotes"), snap: state("list|info|find"), brew: state("list|info|search|deps|outdated", PLAIN_OPTION, { names: /^(?!.*\.rb$)[\w@][\w.+@-]*$/i }), pipx: state("list"), rustup: state("show|(?:toolchain|target|component) list"),
};
const ONLY_OPTIONS = {
  rpm: /^(?:-q[ailcdfR]*|--(?:qf|queryformat|last|whatprovides|requires|provides|changelog)(?:=[^]*)?)$/, dpkg: /^-(?:l|L|s|S|-list|-listfiles|-status|-search|-print-architecture)$/,
  pacman: /^-(?:Q[ilesmodtuqnkcg]*|Ss|Si)$/, crontab: /^-l$/, kill: /^-(?:0|l)$/,
};
export const mayTell = (name) => Object.hasOwn(STATE, name) || Object.hasOwn(ONLY_OPTIONS, name);
// rest: its words, as texts. isElsewhere(path): that file isn't the project's own
export function onlyTells(name, rest, isElsewhere) {
  if (rest.length === 1 && /^--(?:version|help)$/.test(rest[0]) && !/^(?:eval|enable|hash)$/.test(name)) return true;
  const isOption = (text) => text.startsWith("-");
  // (rpm works out %(…) as a command)
  if (Object.hasOwn(ONLY_OPTIONS, name)) return rest.length > 0 && isOption(rest[0]) && rest.every((text) => (isOption(text) ? ONLY_OPTIONS[name].test(text) : !/:\/\//.test(text)) && !/%\s*\(|%\s*\{\s*(?:lua|expand|shrink|load|include|S:|P:|u2p)/i.test(text));
  if (!Object.hasOwn(STATE, name)) return false;
  const { looks, early, valued, options, names } = STATE[name];
  let at = 0;
  while (rest[at] !== undefined && isOption(rest[at]) && (early.test(rest[at]) || valued?.test(rest[at]))) {
    const isValued = valued?.test(rest[at]);
    if (isValued && (rest[at + 1] === undefined || (/^(?:-f|--file)$/.test(rest[at]) && isElsewhere(rest[at + 1])))) return false;
    at += isValued ? 2 : 1;
  }
  const words = rest.slice(at);
  const [one = "", two = ""] = words;
  if (name === "docker" && one === "compose") return onlyTells("docker-compose", words.slice(1), isElsewhere);
  const isTwo = !looks.test(one);
  if (isTwo && !looks.test(`${one} ${two}`)) return false;
  return words.slice(isTwo ? 2 : 1).every((text) => (isOption(text) ? options.test(text) : !names || names.test(text)));
}
