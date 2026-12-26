import { folderListing } from "./folder-mention.js";
import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { relative, resolve } from "node:path";
import { insideStrict } from "../core/path-inside.js";
import { isPdfPath } from "../tools/pdf-read.js";
import { unquotePath } from "./images.js";


const MENTION = /(?<![\p{L}\p{N}_@`])@(?:"([^"\n]+)"|((?:[A-Za-z]:[\\/]|~[\\/]|\.{1,2}[\\/]|\/)?[^\s#@`'"<>|;]+))(?:#L?(\d+)(?:-L?(\d+))?)?/gu;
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
    const path = match[1] ?? match[2]!.replace(/[.,:;!?)\]]+$/, "");
    if (!path) continue;
    const start = match[3] ? Number(match[3]) : undefined;
    const end = match[4] ? Number(match[4]) : start;
    out.push({ raw: match[0], path, ...(start ? { start, end: Math.max(start, end ?? start) } : {}) });
  }
  return out;
}

export function pdfMention(pasted: string, cwd: string): string | null {
  const text = unquotePath(pasted);
  if (!text || text.length > 4_096 || /[\n"]/.test(text) || !isPdfPath(text)) return null;
  const path = [text, text.replace(/\\([ ()&'[\]])/g, "$1")].map(item => resolve(cwd, item)).find(item => { try { return statSync(item).isFile(); } catch { return false; } });
  if (!path) return null;
  const inside = relative(cwd, path), shown = insideStrict(cwd, path) ? inside : path;
  return /[\s#@`'<>|;]/.test(shown) ? `@"${shown}"` : `@${shown}`;
}

function resolveMention(path: string, cwd: string, roots: readonly string[], home: string): string | null {
  const expanded = /^~[\\/]/.test(path) ? resolve(home, path.slice(2)) : resolve(cwd, path);
  if (!existsSync(expanded)) return null;
  let real: string;
  try { real = realpathSync(expanded); } catch { return null; }
  const allowed = [cwd, ...roots].flatMap((root) => { try { return [realpathSync(root)]; } catch { return []; } });
  if (!allowed.some((root) => insideStrict(root, real))) return null;
  try { const found = statSync(real); return found.isFile() || found.isDirectory() ? real : null; } catch { return null; }
}

export interface MentionCandidate { readonly mention: FileMention; readonly file: string }

function mentionCandidates(text: string, cwd: string, roots: readonly string[], home: string): MentionCandidate[] {
  const out: MentionCandidate[] = [], seen = new Set<string>();
  for (const mention of parseFileMentions(text)) {
    const file = resolveMention(mention.path, cwd, roots, home);
    if (!file) continue;
    const key = `${file}#${mention.start ?? ""}-${mention.end ?? ""}`;
    if (seen.has(key)) continue;
    seen.add(key); out.push({ mention, file });
  }
  return out;
}

export async function expandFileMentionsWith(text: string, cwd: string, roots: readonly string[], attach: (candidate: MentionCandidate) => Promise<boolean>,
  home = process.env["HOME"] ?? cwd): Promise<string> {
  if (!text.includes("@")) return text;
  const chosen: MentionCandidate[] = [];
  for (const candidate of mentionCandidates(text, cwd, roots, home)) if (await attach(candidate)) chosen.push(candidate);
  return renderMentions(text, cwd, chosen);
}

export function expandFileMentions(text: string, cwd: string, roots: readonly string[] = [], home = process.env["HOME"] ?? cwd): string {
  if (!text.includes("@")) return text;
  return renderMentions(text, cwd, mentionCandidates(text, cwd, roots, home));
}

function renderMentions(text: string, cwd: string, candidates: readonly MentionCandidate[]): string {
  const blocks: string[] = [];
  let total = 0;
  for (const { mention, file } of candidates) {
    if (blocks.length >= MAX_FILES) break;
    const label = relative(cwd, file) || file, found = statSync(file), size = found.size;
    if (found.isDirectory()) {
      const listing = folderListing(file, label);
      if (listing) { blocks.push(listing); total += listing.length; }
      continue;
    }
    if (isPdfPath(file)) {
      blocks.push(`<file path="${label}" note="PDF: leggilo con read_file, che te lo allega o te ne da' il testo; con pages scegli le pagine"></file>`);
      continue;
    }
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
