import { posix } from "node:path";
import { quoteForShell } from "./text.js";
import type { ToolCallPart } from "./types.js";

const WRAPPERS = new Set(["sudo", "doas", "env", "command", "exec", "nice", "nohup", "time", "timeout", "xargs", "stdbuf", "ionice", "busybox"]);
const SHELLS = new Set(["sh", "bash", "zsh", "dash", "ksh"]);

function shellSegments(command: string): string[][] {
  const segments: string[][] = []; let tokens: string[] = [], token = "", quote = "", escape = false, started = false;
  const endToken = () => { if (started) tokens.push(token); token = ""; started = false; };
  const endSegment = () => { endToken(); if (tokens.length) segments.push(tokens); tokens = []; };
  for (const char of command) {
    if (escape) { token += char; started = true; escape = false; continue; }
    if (char === "\\" && quote !== "'") { escape = true; continue; }
    if (quote) { if (char === quote) quote = ""; else token += char; continue; }
    if (char === "'" || char === '"') { quote = char; started = true; continue; }
    if (/[;&|\r\n()`]/.test(char)) { endSegment(); continue; }
    if (/\s/.test(char)) { endToken(); continue; }
    token += char; started = true;
  }
  endSegment();
  return segments;
}

function commandStart(tokens: readonly string[]): number {
  let index = 0, afterWrapper = false;
  while (index < tokens.length) {
    const token = tokens[index]!, name = posix.basename(token);
    if (/^[A-Za-z_]\w*=/.test(token)) { index++; continue; }
    if (WRAPPERS.has(name)) { afterWrapper = true; index++; continue; }
    if (afterWrapper && (token.startsWith("-") || /^\d+(?:\.\d+)?[smhd]?$/.test(token))) { index++; continue; }
    return index;
  }
  return index;
}

function protectedTarget(raw: string, home: string): boolean {
  if (/^[A-Za-z]:[\\/]*\*?$/.test(raw)) return true;
  let value = raw.replace(/^(?:\$HOME|\$\{HOME\})(?=\/|$)/, home).replace(/^~(?=\/|$)/, home);
  if (!value.startsWith("/")) return false;
  value = value.replace(/\/\*+$/, "").replace(/\/\.$/, "");
  const target = posix.normalize(value || "/").replace(/\/+$/, "") || "/";
  const normalizedHome = posix.normalize(home).replace(/\/+$/, "");
  if (target === "/" || normalizedHome && target === normalizedHome) return true;
  if (posix.dirname(target) === "/") return true;
  return /^\/mnt\/[a-z]$/i.test(target);
}

function removalTargets(tokens: readonly string[]): { recursive: boolean; targets: string[] } {
  let recursive = false, options = true; const targets: string[] = [];
  for (const token of tokens) {
    if (options && token === "--") { options = false; continue; }
    if (options && token.startsWith("--")) { if (token === "--recursive") recursive = true; continue; }
    if (options && token.startsWith("-") && token.length > 1) { if (/[rR]/.test(token.slice(1))) recursive = true; continue; }
    targets.push(token);
  }
  return { recursive, targets };
}

export function catastrophicRemoval(command: string, home: string, depth = 0): string | undefined {
  for (const tokens of shellSegments(command)) {
    let start = commandStart(tokens), name = posix.basename(tokens[start] ?? "");
    if (name !== "rm" && start > 0 && tokens.slice(0, start).some(token => WRAPPERS.has(posix.basename(token)))) {
      const later = tokens.findIndex((token, index) => index >= start && posix.basename(token) === "rm");
      if (later >= 0) { start = later; name = "rm"; }
    }
    if (SHELLS.has(name) && depth < 3) {
      const inline = tokens.indexOf("-c", start + 1);
      if (inline > 0 && tokens[inline + 1]) { const nested = catastrophicRemoval(tokens[inline + 1]!, home, depth + 1); if (nested) return nested; }
      continue;
    }
    if (name !== "rm") continue;
    const { recursive, targets } = removalTargets(tokens.slice(start + 1));
    const hit = recursive ? targets.find(target => protectedTarget(target, home)) : undefined;
    if (hit !== undefined) return hit;
  }
  return undefined;
}

function callCommand(call: ToolCallPart): string | undefined {
  if (["process_run", "process_spawn"].includes(call.name) && Array.isArray(call.input["argv"])) return call.input["argv"].map(arg => quoteForShell(String(arg))).join(" ");
  if (["bash", "monitor", "process_run", "process_spawn"].includes(call.name) && typeof call.input["command"] === "string") return call.input["command"];
  return undefined;
}

export function guardDestructiveCommand(call: ToolCallPart, home: string): void {
  const command = callCommand(call);
  if (command === undefined) return;
  const target = catastrophicRemoval(command, home);
  if (target !== undefined) throw new Error(`Comando rifiutato: rm ricorsivo su ${target} cancellerebbe la home, un disco intero o una cartella di sistema. Indica un percorso piu' specifico.`);
}
