import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { isAbsolute, relative, resolve } from "node:path";


const MENTION = /(?<![\p{L}\p{N}_@`])@((?:[A-Za-z]:[\\/]|~[\\/]|\.{1,2}[\\/]|\/)?[^\s#@`'"<>|;]+)(?:#L?(\d+)(?:-L?(\d+))?)?/gu;
const MAX_FILES = 10;
const MAX_FILE_BYTES = 256 * 1024;
const MAX_TOTAL_CHARS = 400_000;

export interface FileMention {
  readonly raw: string;
  readonly path: string;
  readonly start?: number;
  readonly end?: number;
}

export function parseFileMentions(text: string): readonly FileMention[] {
  const out: FileMention[] = [];
  for (const match of text.matchAll(MENTION)) {
    const path = match[1]!.replace(/[.,:;!?)\]]+$/, "");
    if (!path) continue;
    const start = match[2] ? Number(match[2]) : undefined;
    const end = match[3] ? Number(match[3]) : start;
    out.push({ raw: match[0], path, ...(start ? { start, end: Math.max(start, end ?? start) } : {}) });
  }
  return out;
}

function inside(root: string, path: string): boolean {
  const rel = relative(root, path);
  return rel === "" || (!!rel && !rel.startsWith("..") && !isAbsolute(rel));
}

function resolveMention(path: string, cwd: string, roots: readonly string[], home: string): string | null {
  const expanded = /^~[\\/]/.test(path) ? resolve(home, path.slice(2)) : resolve(cwd, path);
  if (!existsSync(expanded)) return null;
  let real: string;
  try { real = realpathSync(expanded); } catch { return null; }
  const allowed = [cwd, ...roots].flatMap((root) => { try { return [realpathSync(root)]; } catch { return []; } });
  if (!allowed.some((root) => inside(root, real))) return null;
  try { return statSync(real).isFile() ? real : null; } catch { return null; }
}

export function expandFileMentions(text: string, cwd: string, roots: readonly string[] = [], home = process.env["HOME"] ?? cwd): string {
  if (!text.includes("@")) return text;
  const blocks: string[] = [];
  const seen = new Set<string>();
  let total = 0;
  for (const mention of parseFileMentions(text)) {
    if (blocks.length >= MAX_FILES) break;
    const file = resolveMention(mention.path, cwd, roots, home);
    if (!file) continue;
    const key = `${file}#${mention.start ?? ""}-${mention.end ?? ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const label = relative(cwd, file) || file;
    const size = statSync(file).size;
    if (size > MAX_FILE_BYTES * 80) continue;
    if (size > MAX_FILE_BYTES && !mention.start) {
      blocks.push(`<file path="${label}" note="troppo grande: indica le righe con #inizio-fine o leggilo con read_file"></file>`);
      continue;
    }
    let content: string;
    try { content = readFileSync(file, "utf8"); } catch { continue; }
    if (content.includes("\u0000")) continue;
    const lines = content.split(/\r?\n/);
    const from = Math.min(Math.max(1, mention.start ?? 1), lines.length);
    const to = Math.min(mention.end ?? lines.length, lines.length);
    const body = lines.slice(from - 1, to).map((line, i) => `${from + i}\t${line}`).join("\n");
    if (total + body.length > MAX_TOTAL_CHARS) break;
    total += body.length;
    const range = mention.start ? ` lines="${from}-${to}"` : "";
    blocks.push(`<file path="${label}"${range}>\n${body}\n</file>`);
  }
  return blocks.length ? `${text}\n\n${blocks.join("\n\n")}` : text;
}
