import { homedir } from "node:os";
import { basename, isAbsolute, resolve } from "node:path";

export interface ShellWord {
  readonly text: string;
  readonly refs: readonly string[];
  readonly dynamic: boolean;
  readonly unquoted: string;
}

export interface ShellRedirect { readonly word: ShellWord; readonly writes: boolean }

export interface ShellCall {
  readonly program: string;
  readonly word: ShellWord | undefined;
  readonly redirects: readonly ShellRedirect[];
  readonly args: readonly ShellWord[];
  readonly assignments: readonly ShellWord[];
  readonly cwd: string | undefined;
  readonly viaXargs: boolean;
}

type Piece = { readonly kind: "command"; readonly words: readonly ShellWord[]; readonly redirects: readonly ShellRedirect[] } | { readonly kind: "nested"; readonly source: string };

const MAX_DEPTH = 6;
const NAME = /^\$(?:\{[#!]?)?([A-Za-z_]\w*)/;
const WRAPPERS = new Set(["sudo", "doas", "env", "command", "exec", "builtin", "nice", "nohup", "time", "timeout", "xargs", "stdbuf", "ionice", "setsid", "busybox"]);
const SHELLS = new Set(["sh", "bash", "zsh", "dash", "ksh"]);
const KEYWORDS = new Set(["{", "}", "!", "if", "then", "elif", "else", "fi", "while", "until", "do", "done", "time"]);
const VALUE_OPTIONS: Readonly<Record<string, RegExp>> = { sudo: /^-[ugCDhprT]$/, env: /^-[uCS]$/, xargs: /^-[aEdIiLnPs]$/, nice: /^-n$/, timeout: /^-[ks]$/, ionice: /^-[cnp]$/, stdbuf: /^-[ioe]$/ };

function closing(source: string, from: number): number {
  let depth = 1, quote = "";
  for (let at = from; at < source.length; at++) {
    const char = source[at]!;
    if (char === "\\" && quote !== "'") { at++; continue; }
    if (quote) { if (char === quote) quote = ""; continue; }
    if (char === "'" || char === '"') quote = char;
    else if (char === "(") depth++;
    else if (char === ")" && --depth === 0) return at;
  }
  return source.length;
}

function skipHeredocs(source: string, from: number, marks: readonly string[]): number {
  let at = from;
  for (const mark of marks) {
    while (at < source.length) {
      const end = source.indexOf("\n", at), line = source.slice(at, end < 0 ? source.length : end);
      at = end < 0 ? source.length : end + 1;
      if (line.replace(/^\t+/, "") === mark) break;
    }
  }
  return at;
}

function pieces(source: string): readonly Piece[] {
  const out: Piece[] = [];
  let words: ShellWord[] = [], redirects: ShellRedirect[] = [], redirectWrites = false, text = "", unquoted = "", refs: string[] = [], dynamic = false, started = false, skipNext = false, heredocs: string[] = [], heredocNext = false;
  const endWord = (): void => {
    if (started) {
      if (heredocNext) heredocs = [...heredocs, text];
      else if (skipNext) redirects = [...redirects, { word: { text, refs, dynamic, unquoted }, writes: redirectWrites }];
      else words.push({ text, refs, dynamic, unquoted });
      heredocNext = false; skipNext = false;
    }
    text = ""; unquoted = ""; refs = []; dynamic = false; started = false;
  };
  const endCommand = (): void => { endWord(); if (words.length || redirects.length) out.push({ kind: "command", words, redirects }); words = []; redirects = []; };
  const add = (value: string, quoted: boolean): void => { text += value; unquoted += quoted ? "x".repeat(value.length) : value; started = true; };
  const expansion = (at: number, quoted: boolean): number => {
    if (source[at] === "`") {
      let end = at + 1;
      while (end < source.length && source[end] !== "`") end += source[end] === "\\" ? 2 : 1;
      out.push({ kind: "nested", source: source.slice(at + 1, end).replace(/\\([`$\\])/g, "$1") }); dynamic = true; add("$()", quoted);
      return end;
    }
    if (source[at + 1] === "(") {
      const end = closing(source, at + 2);
      if (source[at + 2] !== "(") out.push({ kind: "nested", source: source.slice(at + 2, end) });
      dynamic = true; add("$()", quoted);
      return end;
    }
    const name = NAME.exec(source.slice(at, at + 256));
    if (name) refs = [...refs, name[1]!];
    if (/^\$[A-Za-z0-9_{@*#?!$-]/.test(source.slice(at, at + 2))) dynamic = true;
    if (source[at + 1] === "{") { const end = source.indexOf("}", at), stop = end < 0 ? source.length - 1 : end; add(source.slice(at, stop + 1), true); return stop; }
    add(name ? name[0] : "$", quoted);
    return at + (name ? name[0].length : 1) - 1;
  };
  for (let at = 0; at < source.length; at++) {
    const char = source[at]!;
    if (char === "'") {
      const end = source.indexOf("'", at + 1), stop = end < 0 ? source.length : end;
      add(source.slice(at + 1, stop), true); at = stop;
    } else if (char === '"') {
      started = true;
      for (at++; at < source.length && source[at] !== '"'; at++) {
        if (source[at] === "\\" && /["\\$`\n]/.test(source[at + 1] ?? "")) { at++; if (source[at] !== "\n") add(source[at]!, true); }
        else if (source[at] === "$" || source[at] === "`") at = expansion(at, true);
        else add(source[at]!, true);
      }
    } else if (char === "\\") { at++; if (source[at] !== "\n" && at < source.length) add(source[at]!, true); }
    else if (char === "$" || char === "`") at = expansion(at, false);
    else if (char === "#" && !started) { const end = source.indexOf("\n", at); at = end < 0 ? source.length : end - 1; }
    else if (char === "(") { const end = closing(source, at + 1); if (words.length || started) { endWord(); } out.push({ kind: "nested", source: source.slice(at + 1, end) }); at = end; }
    else if (char === "\n") { endCommand(); if (heredocs.length) { at = skipHeredocs(source, at + 1, heredocs) - 1; heredocs = []; } }
    else if (char === ">" || char === "<" || char === "&" && source[at + 1] === ">") {
      if (/^\d+$/.test(text)) { text = ""; unquoted = ""; started = false; } else endWord();
      const operator = /^(?:<<-?(?!<)|<<<|&?>{1,2}[&|]?|<[&>]?)/.exec(source.slice(at, at + 4))![0];
      if (source[at + operator.length] === "(") { at += operator.length - 1; continue; }
      heredocNext = operator.startsWith("<<") && operator !== "<<<"; skipNext = !heredocNext; redirectWrites = operator.includes(">");
      at += operator.length - 1;
    }
    else if (/[;&|)\r]/.test(char)) endCommand();
    else if (/\s/.test(char)) endWord();
    else add(char, false);
  }
  endCommand();
  return out;
}

export function resolveWord(word: ShellWord, cwd: string | undefined, env: NodeJS.ProcessEnv = process.env): string | undefined {
  const home = env["HOME"] || homedir();
  const text = word.text.replace(/^~(?=\/|$)/, () => word.unquoted.startsWith("~") ? home : "~")
    .replace(/\$(?:\{HOME\}|HOME\b)/g, () => home).replace(/\$(?:\{PWD\}|PWD\b)/g, match => cwd ?? match);
  if (word.dynamic && /[$]/.test(text)) return undefined;
  return isAbsolute(text) ? resolve(text) : cwd === undefined ? undefined : resolve(cwd, text);
}

function unwrap(words: readonly ShellWord[]): { readonly start: number; readonly assignments: readonly ShellWord[]; readonly viaXargs: boolean; readonly chdir?: ShellWord } {
  let start = 0, wrapper = "", viaXargs = false, chdir: ShellWord | undefined;
  const assignments: ShellWord[] = [];
  while (start < words.length) {
    const word = words[start]!, name = basename(word.text);
    if (/^[A-Za-z_]\w*\+?=/.test(word.text)) { assignments.push(word); start++; continue; }
    if (!wrapper && KEYWORDS.has(word.text)) { start++; continue; }
    if (WRAPPERS.has(name)) { wrapper = name; viaXargs ||= name === "xargs"; start++; continue; }
    if (wrapper && word.text.startsWith("-")) {
      const takesValue = VALUE_OPTIONS[wrapper]?.test(word.text) ?? false;
      if (takesValue && (wrapper === "env" && word.text === "-C" || wrapper === "sudo" && word.text === "-D")) chdir = words[start + 1];
      start += takesValue ? 2 : 1; continue;
    }
    if (wrapper === "timeout" && /^\d+(?:\.\d+)?[smhd]?$/.test(word.text)) { start++; continue; }
    break;
  }
  return { start, assignments, viaXargs, ...(chdir ? { chdir } : {}) };
}

export function walkShell(source: string, cwd: string | undefined, visit: (call: ShellCall) => void, env: NodeJS.ProcessEnv = process.env, depth = 0): void {
  if (depth > MAX_DEPTH) return;
  let current = cwd;
  for (const piece of pieces(source)) {
    if (piece.kind === "nested") { walkShell(piece.source, current, visit, env, depth + 1); continue; }
    const { start, assignments, viaXargs, chdir } = unwrap(piece.words), program = basename(piece.words[start]?.text ?? ""), args = piece.words.slice(start + 1);
    const word = piece.words[start], redirects = piece.redirects;
    const here = chdir ? resolveWord(chdir, current, env) : current;
    visit({ program, word, redirects, args, assignments, cwd: here, viaXargs });
    if (SHELLS.has(program)) {
      const inline = args.findIndex(word => /^-[a-z]*c[a-z]*$/.test(word.text));
      if (inline >= 0 && args[inline + 1]) walkShell(args[inline + 1]!.text, here, visit, env, depth + 1);
    } else if (program === "eval") walkShell(args.map(word => word.text).join(" "), here, visit, env, depth + 1);
    else if (program === "cd" || program === "pushd") {
      const target = args.find(word => !/^-[LPe@]+$|^--$/.test(word.text));
      current = target ? target.text === "-" || /^[+-]\d+$/.test(target.text) ? undefined : resolveWord(target, current, env) : env["HOME"] || homedir();
    } else if (program === "popd") current = undefined;
  }
}

export const quoteArguments = (argv: readonly string[]): string => argv.map(arg => "'" + arg.replace(/'/g, "'\\''") + "'").join(" ");
