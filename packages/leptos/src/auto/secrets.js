const NAMES_A_SECRET = /TOKEN|SECRET|CREDENTIAL|(?:^|_)(?:PASS(?:WORD|WD|PHRASE)?|PWD|PAT|(?:API)?KEY)(?:_|$)|PASSWORD|PASSWD/i;
const PATH = /^(?:~|\.{1,2})?\/[^+=]*$/;
const SHORTEST = 8;
const HIDDEN = "[hidden]";

const QUOTED = `"(?:\\\\.|[^"\\\\\\n])+"|'[^'\\n]+'`;
const VALUE = `(?:${QUOTED}|(?:[^\\s&]|&(?!\\w+=))+)`;
const LONG_VALUE = `(?:${QUOTED}|(?:[^\\s&]|&(?!\\w+=)){${SHORTEST},})`;
const IS = `["']?[ \\t]*[=:][ \\t]*`;
const PATTERNS = [
  /()-----BEGIN [A-Z0-9 ]*PRIVATE KEY[A-Z ]*-----[^]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY[A-Z ]*-----|$)/g,
  /(\b(?:Bearer|Basic)\s+)[\w.~+/=-]{8,}/gi,
  /()(?<![A-Za-z0-9])(?:sk-|[sr]k_(?:live|test)_|gh[opsur]_|github_pat_|glpat-|hf_|npm_|xox[a-z]-)[\w-]{16,}/g,
  /()\bA(?:KIA|SIA)[0-9A-Z]{16}\b/g,
  /()\bAIza[\w-]{30,}/g,
  /()\beyJ[\w-]{8,8000}\.[\w-]{8,}(?:\.[\w-]+)?/g,
  /()\$(?:1|2[abxy]?|5|6|7|y|gy|argon2\w*)\$[^\s:'"]{8,}/g,
  // in an address: https://user:password@host (a password can have an @ in it)
  /(:\/\/[^\s:@/]*:)[^\s/]+(?=@)/g,
  // (a Wi-Fi password can have spaces)
  /((?<![A-Za-z])psk["']?[ \t]*[=:][ \t]*)[^\s][^\n]*/gi,
  // of a variable: DB_PASS=, SECRET_KEY_BASE=, GITHUB_PAT=
  new RegExp(`(\\b[A-Z][A-Z0-9_]*(?:_KEY|_PASS|_PWD|_PAT|_SECRET|_TOKEN)[A-Z0-9_]*=)${VALUE}`, "g"),
  // ("passwd:" is a line of nsswitch.conf)
  new RegExp(`((?:(?:password|passphrase|pass|pwd|api[_-]?key|access[_-]?key|secret[_-]?key|private[_-]?key|preshared[_-]?key)${IS}|passwd["']?[ \\t]*=[ \\t]*))${VALUE}`, "gi"),
  // (a short value after these is a word, as in "unexpected token: if")
  new RegExp(`((?:token|secret|auth)${IS})${LONG_VALUE}`, "gi"),
  new RegExp(`(--?pass(?:word|wd|phrase)?[ \\t]+)${VALUE}`, "gi"),
  // .netrc
  /(\blogin[ \t]+\S+[ \t]+password[ \t]+)\S+/gi,
];

// The values that must not be shown: those of variables with a telling name, and more.
export function secretsOf(env, more = []) {
  const named = Object.entries(env).filter(([name, value]) => NAMES_A_SECRET.test(name) && !PATH.test(value)).map(([, value]) => value);
  return [...new Set([...named, ...more].map((value) => String(value ?? "").trim()))].filter(({ length }) => length >= SHORTEST).sort((a, b) => b.length - a.length);
}

export function hide(text, secrets = []) {
  const known = secrets.reduce((left, secret) => left.replaceAll(secret, HIDDEN), text);
  return PATTERNS.reduce((left, pattern) => left.replace(pattern, `$1${HIDDEN}`), known);
}
