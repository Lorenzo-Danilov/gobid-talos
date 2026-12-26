import { accessSync, constants } from "node:fs";
import { readdir, stat } from "node:fs/promises";
import { delimiter, isAbsolute, join, resolve } from "node:path";
import { homeDirFromEnv } from "../core/env-paths.js";
import { parseShellInput } from "../core/user-shell.js";
import type { ModCompletion } from "./mod-autocomplete.js";
import { tr } from "./i18n.js";

const MAX_ROWS = 50, MAX_HISTORY = 8, FRESH_MS = 10_000;
const BUILTINS = ["alias", "cd", "command", "echo", "eval", "exit", "export", "history", "pwd", "read", "set", "source", "test", "type", "ulimit", "umask", "unset", "wait"];
const WRAPPERS = new Set(["sudo", "env", "time", "nohup", "exec", "command", "xargs", "nice"]);
const SPECIAL = /[\s"'\\$`&|;<>()*?[\]{}!#]/;
const UNSAFE = /[\x00-\x1f\x7f]/;

export interface ShellWord { readonly start: number; readonly raw: string; readonly value: string; readonly quote: string; readonly command: boolean; readonly program: string }

export function shellWordAt(line: string, from: number): ShellWord {
  let start = from, value = "", quote = "", opened = "", first = true, program = "", dynamic = false, raw = false;
  const close = (end: number): void => {
    if (raw && first && !/^\w+=/.test(value) && !WRAPPERS.has(value)) { first = false; program = value; }
    start = end; value = ""; opened = ""; raw = false;
  };
  for (let at = from; at < line.length; at++) {
    const char = line[at]!;
    if (quote) {
      if (char === quote) quote = "";
      else if (char === "\\" && quote === '"' && at + 1 < line.length) value += line[++at];
      else value += char;
      if (char === "$" && quote === '"') dynamic = true;
    } else if (/\s/.test(char)) { close(at + 1); dynamic = false; }
    else if (/[|&;(<>]/.test(char)) { close(at + 1); dynamic = false; if (!/[<>]/.test(char)) { first = true; program = ""; } else { first = false; program = ""; } }
    else if (char === "\\") { raw = true; if (at + 1 < line.length) value += line[++at]; }
    else if (char === "'" || char === '"') { quote = char; opened = char; raw = true; }
    else { raw = true; value += char; if (char === "$" || char === "`") dynamic = true; }
  }
  return { start, raw: line.slice(start), value: dynamic ? "\0" : value, quote: quote ? opened : "", command: first, program };
}

function written(name: string, quote: string): string | undefined {
  if (UNSAFE.test(name)) return undefined;
  if (quote) return name.includes(quote) || quote === '"' && /[$`\\!]/.test(name) ? undefined : name;
  if (!SPECIAL.test(name)) return name;
  return process.platform === "win32" ? undefined : name.replace(new RegExp(SPECIAL.source, "g"), "\\$&");
}

const commonPrefix = (values: readonly string[]): string => values.reduce((left, right) => {
  let size = 0;
  while (size < left.length && left[size] === right[size]) size++;
  return left.slice(0, size);
});

export class ShellSuggestions {
  private rows: readonly ModCompletion[] = [];
  private key = "";
  private programs: { readonly path: string; readonly at: number; readonly names: readonly string[] } | undefined;
  private saved: { readonly at: number; readonly lines: readonly string[] } | undefined;
  constructor(private readonly options: {
    readonly cwd: () => string;
    readonly env: NodeJS.ProcessEnv;
    readonly recent: () => readonly string[];
    readonly history: () => Promise<readonly string[]>;
    readonly changed: () => void;
    readonly now?: () => number;
  }) {}

  suggestions(text: string, cursor: number): readonly ModCompletion[] {
    return this.key && this.key === JSON.stringify([text, cursor]) ? this.rows : [];
  }

  async complete(text: string, cursor: number, place: (text: string, cursor: number) => boolean): Promise<void> {
    const shell = parseShellInput(text), head = text.slice(0, cursor);
    if (!shell || !parseShellInput(head)) return;
    const mark = shell.silent && cursor > 1 ? 2 : 1, word = shellWordAt(head, mark);
    const [past, words] = await Promise.all([cursor === text.length ? this.past(head.slice(mark).trimStart(), mark, head) : [], this.words(word)]);
    const rows = [...past, ...words.map(({ name, folder }) => this.row(word, cursor, name, folder)).filter(row => row !== undefined)].slice(0, MAX_ROWS);
    const show = (line: string, at: number): void => { this.key = rows.length > 1 ? JSON.stringify([line, at]) : ""; this.rows = rows.map(row => ({ ...row, replace: { ...row.replace, end: at } })); };
    if (rows.length === 1) {
      const only = rows[0]!;
      this.key = "";
      place(text.slice(0, only.replace.start) + only.value + text.slice(cursor), only.replace.start + only.value.length);
      return;
    }
    const shared = !past.length && rows.length ? commonPrefix(rows.map(row => row.value)) : "";
    if (shared.length > word.raw.length && shared.startsWith(word.raw) && !/\\$/.test(shared)) {
      const next = text.slice(0, word.start) + shared + text.slice(cursor), at = word.start + shared.length;
      show(next, at);
      if (!place(next, at)) this.key = "";
    } else { show(text, cursor); if (!place(text, cursor)) this.key = ""; }
    this.options.changed();
  }

  private row(word: ShellWord, cursor: number, name: string, folder: boolean): ModCompletion | undefined {
    const text = written(name, word.quote);
    if (text === undefined) return undefined;
    const kept = word.raw.slice(0, word.raw.lastIndexOf("/") + 1) || word.quote;
    return { name: name + (folder ? "/" : ""), description: folder ? tr("cartella", "folder") : "", value: kept + text + (folder ? "/" : word.quote + " "), pick: true, replace: { start: word.start, end: cursor } };
  }

  private async past(typed: string, mark: number, head: string): Promise<readonly ModCompletion[]> {
    const now = (this.options.now ?? Date.now)();
    if (!this.saved || now - this.saved.at > FRESH_MS) this.saved = { at: now, lines: await this.options.history().catch(() => []) };
    const lines = [...this.options.recent().toReversed(), ...this.saved.lines].flatMap(line => { const shell = parseShellInput(line); return shell?.command && !UNSAFE.test(shell.command) ? [shell.command] : []; });
    return [...new Set(lines)].filter(line => line !== typed.trimEnd() && line.startsWith(typed)).slice(0, MAX_HISTORY)
      .map(line => ({ name: line, description: tr("già usato", "used before"), value: line, pick: true, replace: { start: mark, end: head.length } }));
  }

  private async words(word: ShellWord): Promise<readonly { readonly name: string; readonly folder: boolean }[]> {
    if (word.value.includes("\0")) return [];
    if (word.command && !/[/~]|^\./.test(word.value)) {
      if (!word.value) return [];
      return (await this.executables()).filter(name => name.startsWith(word.value)).slice(0, MAX_ROWS).map(name => ({ name, folder: false }));
    }
    const cut = word.value.lastIndexOf("/") + 1, folder = word.value.slice(0, cut), typed = word.value.slice(cut);
    if (!cut && typed === "~") return [];
    const home = homeDirFromEnv(this.options.env), base = folder.startsWith("~/") && !word.quote ? join(home, folder.slice(2)) : isAbsolute(folder) ? folder : resolve(this.options.cwd(), folder);
    const entries = await readdir(base, { withFileTypes: true }).catch(() => []);
    const found = await Promise.all(entries.filter(entry => entry.name.startsWith(typed) && (typed.startsWith(".") || !entry.name.startsWith("."))).slice(0, 2000)
      .map(async entry => ({ name: entry.name, folder: entry.isDirectory() || entry.isSymbolicLink() && await stat(join(base, entry.name)).then(info => info.isDirectory(), () => false) })));
    return found.filter(entry => entry.folder || word.program !== "cd").sort((left, right) => left.name.localeCompare(right.name)).slice(0, MAX_ROWS);
  }

  private async executables(): Promise<readonly string[]> {
    const path = this.options.env["PATH"] ?? "", now = (this.options.now ?? Date.now)();
    if (this.programs?.path === path && now - this.programs.at < FRESH_MS) return this.programs.names;
    const names = new Set(BUILTINS);
    await Promise.all([...new Set(path.split(delimiter))].filter(isAbsolute).map(async folder => {
      for (const entry of await readdir(folder, { withFileTypes: true }).catch(() => [])) {
        if (entry.isDirectory() || UNSAFE.test(entry.name)) continue;
        if (process.platform === "win32") { if (/\.(?:exe|cmd|bat)$/i.test(entry.name)) names.add(entry.name.replace(/\.\w+$/, "")); continue; }
        try { accessSync(join(folder, entry.name), constants.X_OK); names.add(entry.name); } catch { continue; }
      }
    }));
    this.programs = { path, at: now, names: [...names].sort() };
    return this.programs.names;
  }
}
