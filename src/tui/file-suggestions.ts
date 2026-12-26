import { isPdfPath } from "../tools/pdf-path.js";
import { readdir } from "node:fs/promises";
import { basename, join, posix } from "node:path";
import { insideStrict } from "../core/path-inside.js";
import { CODE_SEARCH_IGNORE, isBinaryName } from "../tools/code-search.js";
import { isIgnored, loadGitignore, type IgnoreRule } from "../tools/gitignore.js";
import type { ModCompletion } from "./mod-autocomplete.js";
import { tr } from "./i18n.js";

const TOKEN = /(?<![\p{L}\p{N}_@`])@(?:"([^"\n]*)|([^\s#@`'"<>|;]*))$/u;
const UNQUOTED = /^[^\s#@`'"<>|;]+$/;
const MAX_FILES = 50_000;
const MAX_ROWS = 50;
const FRESH_MS = 4000;

export interface ProjectPath { readonly path: string; readonly directory: boolean }

export interface MentionToken { readonly query: string; readonly start: number }

export function mentionToken(text: string, cursor: number): MentionToken | undefined {
  const match = TOKEN.exec(text.slice(0, cursor));
  return match ? { query: match[1] ?? match[2] ?? "", start: match.index } : undefined;
}

export async function listProjectPaths(root: string, signal?: AbortSignal, max = MAX_FILES): Promise<readonly ProjectPath[]> {
  const found: ProjectPath[] = [];
  let level: readonly { readonly rel: string; readonly rules: readonly IgnoreRule[] }[] = [{ rel: "", rules: [] }];
  while (level.length && found.length < max && !signal?.aborted) {
    const next: { rel: string; rules: readonly IgnoreRule[] }[] = [];
    for (let at = 0; at < level.length && found.length < max && !signal?.aborted; at += 16) {
      const batch = level.slice(at, at + 16);
      const listed = await Promise.all(batch.map(({ rel }) => readdir(join(root, rel), { withFileTypes: true }).catch(() => [])));
      listed.forEach((entries, index) => {
        const { rel: folder, rules: inherited } = batch[index]!;
        const own = entries.some(entry => entry.name === ".gitignore" && entry.isFile()) ? loadGitignore(root, folder) : [];
        const rules = own.length ? [...inherited, ...own] : inherited;
        for (const entry of entries) {
          const path = folder ? `${folder}/${entry.name}` : entry.name, directory = entry.isDirectory();
          if (/[\x00-\x1f\x7f"]/.test(entry.name) || rules.length && isIgnored(rules, path, directory)) continue;
          if (directory) {
            if (CODE_SEARCH_IGNORE.has(entry.name) || entry.name.startsWith(".")) continue;
            found.push({ path, directory });
            next.push({ rel: path, rules });
          } else if (entry.isFile() && (!isBinaryName(entry.name) || isPdfPath(entry.name))) found.push({ path, directory });
        }
      });
    }
    level = next;
  }
  return found.slice(0, max);
}

function scattered(needle: string, text: string): number | undefined {
  let at = -1, gaps = 0;
  for (const letter of needle) {
    const next = text.indexOf(letter, at + 1);
    if (next < 0) return undefined;
    if (at >= 0) gaps += next - at - 1;
    at = next;
  }
  return gaps;
}

function score(query: string, entry: ProjectPath): number | undefined {
  const path = entry.path.toLowerCase(), name = posix.basename(path), depth = path.split("/").length;
  const cost = depth + path.length / 200 + (entry.directory ? 0.5 : 0);
  if (name === query) return cost;
  if (name.startsWith(query)) return 100 + cost;
  if (path.startsWith(query)) return 200 + cost;
  if (name.split(/[-_. ]/).some(part => part.startsWith(query))) return 300 + cost;
  if (name.includes(query)) return 400 + cost;
  if (path.includes(query)) return 500 + cost;
  const inName = scattered(query, name);
  if (inName !== undefined) return 600 + inName * 4 + cost;
  const inPath = query.length > 2 ? scattered(query, path) : undefined;
  return inPath === undefined ? undefined : 1000 + inPath * 4 + cost;
}

const byName = (a: ProjectPath, b: ProjectPath): number => Number(b.directory) - Number(a.directory) || a.path.localeCompare(b.path);

export function matchPaths(paths: readonly ProjectPath[], rawQuery: string, limit = MAX_ROWS): readonly ProjectPath[] {
  const query = rawQuery.replace(/\\/g, "/").replace(/^(?:\.\/)+/, "").toLowerCase();
  if (!query || query.endsWith("/")) {
    return paths.filter(entry => {
      const path = entry.path.toLowerCase();
      return path.startsWith(query) && path.length > query.length && !path.slice(query.length).includes("/");
    }).sort(byName).slice(0, limit);
  }
  return paths.flatMap(entry => {
    const rank = score(query, entry);
    return rank === undefined ? [] : [{ entry, rank }];
  }).sort((a, b) => a.rank - b.rank || (a.entry.path < b.entry.path ? -1 : 1)).slice(0, limit).map(({ entry }) => entry);
}

function reference(path: string, directory: boolean): string {
  const target = directory ? path + "/" : path;
  if (UNQUOTED.test(target)) return "@" + target + (directory ? "" : " ");
  return '@"' + target + (directory ? "" : '" ');
}

export class FileSuggestions {
  private paths: readonly ProjectPath[] = [];
  private loadedFor = "";
  private loadedAt = -Infinity;
  private loading = "";
  private memo: { readonly key: string; readonly paths: readonly ProjectPath[]; readonly rows: readonly ModCompletion[] } | undefined;

  constructor(private readonly options: {
    readonly roots: () => readonly string[];
    readonly changed: () => void;
    readonly lifetime?: AbortSignal;
    readonly now?: () => number;
  }) {}

  suggestions(text: string, cursor: number): readonly ModCompletion[] {
    if (!text.includes("@") || this.options.lifetime?.aborted) return [];
    const token = mentionToken(text, cursor);
    if (!token) return [];
    this.refresh();
    const key = JSON.stringify([token.query, token.start, cursor]);
    if (this.memo?.key === key && this.memo.paths === this.paths) return this.memo.rows;
    const rows = this.rows(token, cursor);
    this.memo = { key, paths: this.paths, rows };
    return rows;
  }

  private rows(token: MentionToken, cursor: number): readonly ModCompletion[] {
    if (token.query && this.paths.some(entry => !entry.directory && entry.path === token.query)) return [];
    return matchPaths(this.paths, token.query).map(({ path, directory }) => {
      const folder = posix.dirname(path);
      return {
        name: basename(path) + (directory ? "/" : ""),
        description: folder === "." ? directory ? tr("cartella", "folder") : "" : folder + "/",
        value: reference(path, directory), pick: true, open: directory, replace: { start: token.start, end: cursor },
      };
    });
  }

  private refresh(): void {
    const now = this.options.now ?? Date.now, roots = this.options.roots(), key = roots.join("\n");
    if (this.loading === key || this.loadedFor === key && now() - this.loadedAt < FRESH_MS) return;
    this.loading = key;
    if (this.loadedFor !== key) this.paths = [];
    void loadRoots(roots, this.options.lifetime).then(paths => {
      if (this.loading !== key || this.options.lifetime?.aborted) return;
      const same = paths.length === this.paths.length && paths.every((entry, index) => entry.path === this.paths[index]!.path);
      this.loading = ""; this.loadedFor = key; this.loadedAt = now();
      if (same) return;
      this.paths = paths;
      this.options.changed();
    });
  }
}

async function loadRoots(roots: readonly string[], signal?: AbortSignal): Promise<readonly ProjectPath[]> {
  const [main, ...others] = roots;
  if (!main) return [];
  const own = await listProjectPaths(main, signal);
  const extra = await Promise.all([...new Set(others)].filter(root => root !== main && !insideStrict(main, root)).map(async root =>
    (await listProjectPaths(root, signal, 10_000)).map(entry => ({ ...entry, path: join(root, entry.path).replace(/\\/g, "/") }))));
  return [...own, ...extra.flat()];
}
