import { basename } from "node:path";

const SEARCH_PROGRAMS = new Set(["rg", "grep", "egrep", "fgrep", "zgrep", "ag", "ack"]);
const SEPARATORS = ["&&", "||", "|&", "|", ";", "&", "\n"];

export function lastSimpleCommand(command: string): string {
  let start = 0, quote: string | null = null;
  for (let at = 0; at < command.length; at++) {
    const char = command[at]!;
    if (quote) {
      if (char === "\\" && quote === '"') at++;
      else if (char === quote) quote = null;
      continue;
    }
    if (char === "\\") { at++; continue; }
    if (char === "'" || char === '"') { quote = char; continue; }
    const separator = SEPARATORS.find(token => command.startsWith(token, at));
    if (separator) { start = at + separator.length; at += separator.length - 1; }
  }
  return command.slice(start).trim();
}

export function isNoMatchExit(command: string, code: number | null, stderrSeen: boolean): boolean {
  if (code !== 1 || stderrSeen) return false;
  const words = lastSimpleCommand(command).split(/\s+/).filter(Boolean);
  while (words.length && (/^[A-Za-z_][A-Za-z0-9_]*=/.test(words[0]!) || words[0] === "command")) words.shift();
  const program = basename(words[0] ?? "").replace(/^\\/, "");
  if (program === "git") return words[1] === "grep";
  return SEARCH_PROGRAMS.has(program);
}
