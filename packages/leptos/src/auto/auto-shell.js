/* Reads a shell line into the commands it would start, for cli/auto-rules.js. It isn't a shell: where it can't be
   sure it says so (unsure), and it rather sees a command that isn't one than misses one that is. */

const UNKNOWN = "\0";
const MOST_DEEP = 40;
const MOST_COMMANDS = 1500;
const ESCAPES = { n: "\n", t: "\t", r: "\r", a: "\x07", b: "\b", e: "\x1b", E: "\x1b", f: "\f", v: "\v" };
const isSpace = (c) => c === " " || c === "\t";
const isOpenTest = ({ words, inTest }) => (inTest || words.some(({ text }) => text === "[[")) && !words.some(({ text }) => text === "]]");
const ENDS_WORD = new Set([" ", "\t", "\n", ";", "&", "|", "<", ">", "(", ")"]);

/* → { commands: [{ words, redirects: [{ op, word }], input: [text], line, inTest }], unsure, hidden, variables }
   words: { text, sure, glob, brace }. text has a NUL where only the shell knows what comes there.
   line: commands with the same one are a pipeline, in this order. inTest: behind an && in [[ ]].
   hidden: it uses ${!x} or ${x@P}, which can be anything. known: what $HOME and $PWD are. */
export function readLine(source, known = {}) {
  const found = { commands: [], unsure: false, hidden: false, variables: new Set() };
  // (a << in arithmetic is no heredoc: then nothing may be skipped as the text of one)
  const ARITHMETIC = /\(\(|\$\[/;
  const whole = source;
  const noTexts = () => ARITHMETIC.test((source === whole ? source.slice(0, at) : whole).replace(/\\\n/g, ""));
  let lines = 0;
  let at = 0;
  let waiting = [];
  let deep = 0;
  const doubt = () => { found.unsure = true; };
  const deeper = (work) => {
    if (++deep > MOST_DEEP) throw new Error("too deep");
    const result = work();
    deep--;
    return result;
  };
  const apart = (text) => deeper(() => {
    const kept = [source, at, waiting];
    [source, at, waiting] = [text, 0, []];
    commandsUntil("");
    [source, at, waiting] = kept;
  });

  // at a backtick
  function backticks(inQuotes) {
    let text = "";
    for (at++; at < source.length && source[at] !== "`"; at++) {
      if (source[at] === "\\" && ("`\\$".includes(source[at + 1]) || (inQuotes && source[at + 1] === "\""))) at++;
      text += source[at] ?? "";
    }
    if (at >= source.length) doubt();
    at++;
    apart(text);
  }

  // behind ${
  function braces() {
    if (/[\s|]/.test(source[at] ?? "")) {
      doubt();
      deeper(() => commandsUntil("}"));
      return;
    }
    const name = /^[!#]?(\w+)/.exec(source.slice(at, at + 200));
    if (name) found.variables.add(name[1]);
    if (source[at] === "!") found.hidden = true;
    while (at < source.length) {
      const c = source[at];
      if (c === "}") {
        at++;
        return;
      }
      if (c === "\\") at += 2;
      else if (c === "`") backticks(false);
      else if (c === "$") dollar(true);
      else {
        if (c === "'" || c === "\"") doubt();
        if (c === "@" && source[at + 1] === "P") found.hidden = true;
        at++;
      }
    }
    doubt();
  }

  // at a $ → what is known of its text
  function dollar(inQuotes) {
    const next = source[++at];
    if (next === "(") {
      at++;
      deeper(() => commandsUntil(")"));
      return UNKNOWN;
    }
    if (next === "{") {
      at++;
      const place = /^(HOME|PWD)\}/.exec(source.slice(at, at + 5));
      deeper(braces);
      return known[place?.[1]] ?? UNKNOWN;
    }
    const name = /^(?:[a-zA-Z_]\w*|[\d@*#?$!-])/.exec(source.slice(at, at + 200))?.[0];
    if (name) {
      at += name.length;
      while (name.length > 100 && /\w/.test(source[at] ?? "")) at++;
      found.variables.add(name);
      return known[name] ?? UNKNOWN;
    }
    if (next === "'" && !inQuotes) {
      at++;
      return cQuoted();
    }
    if (next === "\"" && !inQuotes) return "";
    if (next === "[") {
      doubt();
      return UNKNOWN;
    }
    return null;
  }

  // behind $'
  function cQuoted() {
    let text = "";
    while (at < source.length && source[at] !== "'") {
      if (source[at] !== "\\") {
        text += source[at++];
        continue;
      }
      const code = /^\\(?:x([\da-f]{1,2})|u([\da-f]{1,4})|U([\da-f]{1,8})|([0-7]{1,3})|c([^]))/i.exec(source.slice(at, at + 12));
      if (code) {
        const [all, x, u, U, octal] = code;
        const number = parseInt(x ?? u ?? U ?? octal ?? "0", octal ? 8 : 16);
        text += number && number < 0x110000 ? String.fromCodePoint(number) : UNKNOWN;
        at += all.length;
        // (\c' : a shell sees the end of the text there)
        if (/^\\c/i.test(all)) doubt();
      } else {
        text += ESCAPES[source[at + 1]] ?? source[at + 1] ?? "";
        at += 2;
      }
    }
    if (at >= source.length) doubt();
    at++;
    return text;
  }

  // behind a " (or a whole heredoc) → { text, sure }
  function doubleQuoted(end) {
    let text = "";
    let sure = true;
    while (at < source.length && source[at] !== end) {
      const c = source[at];
      if (c === "\\") {
        const next = source[at + 1] ?? "";
        if (next !== "\n") text += "$`\"\\".includes(next) ? next : c + next;
        at += 2;
      } else if (c === "`") {
        backticks(true);
        text += UNKNOWN;
        sure = false;
      } else if (c === "$") {
        const got = dollar(true);
        text += got ?? "$";
        if (got !== null) sure = false;
      } else {
        if (c === "\n" && waiting.length) doubt();
        text += c;
        at++;
      }
    }
    if (end && at >= source.length) doubt();
    at++;
    return { text, sure };
  }

  // → the word that starts here, or null
  function word() {
    const one = { text: "", sure: true, glob: false, brace: false, plain: true };
    const from = at;
    let braceAt = -1;
    const open = () => { one.plain = false; };
    while (at < source.length) {
      const c = source[at];
      if (ENDS_WORD.has(c)) {
        if ((c === "<" || c === ">") && source[at + 1] === "(") {
          at += 2;
          deeper(() => commandsUntil(")"));
          one.text += UNKNOWN;
          one.sure = false;
          continue;
        }
        break;
      }
      if (c === "\\") {
        if (source[at + 1] !== "\n") {
          one.text += source[at + 1] ?? "";
          open();
        }
        at += 2;
      } else if (c === "'") {
        const end = source.indexOf("'", at + 1);
        if (end < 0) {
          doubt();
          at++;
          continue;
        }
        const text = source.slice(at + 1, end);
        at = end + 1;
        one.text += text;
        open();
        if (waiting.length && text.includes("\n")) doubt();
        // (later something may still run what is in it, like ${x@P} or a PS4)
        if (/\$\((?!NF|\d)/.test(text)) apart(text);
      } else if (c === "\"") {
        at++;
        const { text, sure } = doubleQuoted("\"");
        one.text += text;
        one.sure &&= sure;
        open();
      } else if (c === "`") {
        backticks(false);
        one.text += UNKNOWN;
        one.sure = false;
      } else if (c === "$") {
        const isQuote = "'\"".includes(source[at + 1] ?? " ");
        const got = dollar(false);
        one.text += got ?? "$";
        if (isQuote) open();
        else if (got !== null) one.sure = false;
      } else {
        if (c === "*" || c === "?" || c === "[") one.glob = true;
        if (c === "{") braceAt = one.text.length;
        if (c === "}" && braceAt >= 0 && /,|\.\./.test(one.text.slice(braceAt))) one.brace = true;
        if (c === "," && braceAt >= 0) one.comma = true;
        if (c === "}" && one.comma) one.brace = true;
        one.text += c;
        at++;
      }
    }
    if (/^\[\[?$/.test(one.text)) one.glob = false;
    // (test, let, [[ and more work out what is between the brackets of a[…], whatever the quotes were)
    if (/\w\[[^\]]*(?:`|\$\()/.test(one.text)) apart(one.text);
    return at === from ? null : one;
  }

  // The texts of the heredocs, which start on the line that begins here.
  function texts() {
    for (const { end, quoted, tabs, command, isUnsure } of waiting.splice(0)) {
      const from = at;
      let isEnd = false;
      let odd = false;
      const lines = [];
      while (at < source.length && !isEnd) {
        const stop = source.indexOf("\n", at);
        const raw = source.slice(at, stop < 0 ? source.length : stop);
        at = stop < 0 ? source.length : stop + 1;
        const line = tabs ? raw.replace(/^\t+/, "") : raw;
        isEnd = line === end;
        if (!isEnd) lines.push(line);
        if (!isEnd && line.trimStart().startsWith(end)) odd = true;
      }
      // (a \ at the end of a line joins two of them, also into the word that ends this)
      if (!quoted && (lines.at(-1)?.endsWith("\\") || lines.join("\n").replace(/\\\n\t*/g, "").split("\n").some((line) => line.trimStart().startsWith(end)))) odd = true;
      if (!isEnd || odd || isUnsure) {
        doubt();
        at = from;
        return;
      }
      const text = lines.join("\n");
      if (quoted || !/[$`]/.test(text)) command.input.push(text);
      else {
        const kept = [source, at];
        [source, at] = [text, 0];
        command.input.push(deeper(() => doubleQuoted("")).text);
        [source, at] = kept;
      }
    }
  }

  function commandsUntil(closer) {
    let command;
    let line = ++lines;
    const next = (joined) => {
      if (!joined) line = ++lines;
      command = { words: [], redirects: [], input: [], line, inTest: command ? isOpenTest(command) : false };
    };
    const done = () => {
      if (command.words.length || command.redirects.length) found.commands.push(command);
      if (found.commands.length > MOST_COMMANDS) throw new Error("too long");
    };
    const skip = () => {
      while (at < source.length && (isSpace(source[at]) || source.startsWith("\\\n", at))) at += source[at] === "\\" ? 2 : 1;
    };
    next();
    while (at < source.length) {
      skip();
      const c = source[at];
      if (c === undefined) break;
      if (c === closer && (c === ")" || !command.words.length)) {
        at++;
        // (a heredoc that began in here has its text who knows where)
        if (waiting.length && closer) {
          waiting = [];
          doubt();
        }
        return done();
      }
      if (c === "#") {
        while (at < source.length && source[at] !== "\n") at++;
      } else if (c === "\n") {
        at++;
        done();
        next();
        if (waiting.length) texts();
      } else if (c === ";" || c === ")") {
        at++;
        done();
        next();
      } else if (c === "(") {
        // (a !(b): with extglob that is a pattern)
        const last = command.words.at(-1);
        if (last && at && "!@?+*".includes(source[at - 1])) Object.assign(last, { glob: true, text: `${last.text.slice(0, -1)}*` });
        at++;
        // (in a word it is a list, a function or a pattern: what is in it is read as commands all the same)
        done();
        deeper(() => commandsUntil(")"));
        next(true);
      } else if (c === "|") {
        const isOr = source[at + 1] === "|";
        at += isOr || source[at + 1] === "&" ? 2 : 1;
        done();
        next(!isOr);
      } else if (c === "&" && source[at + 1] !== ">") {
        at += source[at + 1] === "&" ? 2 : 1;
        done();
        next();
      } else if (c === "<" && source[at + 1] === "(" || c === ">" && source[at + 1] === "(") {
        command.words.push(word());
      } else if (c === "<" || c === ">" || c === "&") {
        const op = /^(?:<<<|<<-|<<|<>|<&|<|&>>|&>[|!]?|>>[|!]?|>&|>[|!]?)/.exec(source.slice(at, at + 4))[0];
        at += op.length;
        skip();
        const from = at;
        const target = word();
        if (op === "<<" || op === "<<-") {
          // (a $HOME there stands for those five letters)
          if (!target || command.words.some(({ glob }) => glob) || /[$`]/.test(source.slice(from, at))) doubt();
          else waiting.push({ end: target.text, quoted: !target.plain, tabs: op === "<<-", command, isUnsure: noTexts() });
        } else if (op === "<<<") command.input.push(target?.text ?? "");
        else if (target && !(op.endsWith("&") && /^(?:\d+|-|\d+-)$/.test(target.text))) command.redirects.push({ op, word: target });
      } else {
        const from = at;
        const one = word();
        // (the 2 of 2>)
        if ((source[at] === ">" || source[at] === "<") && /^(?:\d+|\{\w+\})$/.test(source.slice(from, at))) continue;
        if (one.text === "case" && deep) doubt();
        if (one.text || !one.plain || !one.sure) command.words.push(one);
      }
    }
    if (closer) doubt();
    done();
  }

  while (at < source.length) commandsUntil("");
  return found;
}

const MOST_WAYS = 200;
// what a shell makes of a{b,c}d
export function withoutBraces(text) {
  const ways = [text];
  for (let i = 0; i < ways.length && ways.length < MOST_WAYS;) {
    const [all, inner] = /\{([^{}]*,[^{}]*)\}/.exec(ways[i]) ?? [];
    if (!all) i++;
    else ways.splice(i, 1, ...inner.split(",").map((part) => ways[i].replace(all, () => part)));
  }
  return ways.slice(0, MOST_WAYS);
}
