import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  applyBuild, buildCodeMap, removeFiles, stampsOf, underRoot, type CodeWikiState, type FileStamp, type SourceFile,
} from "./code-wiki-model.js";
import { readHistory } from "./code-wiki-history.js";
import { planFor } from "./code-wiki-read.js";
import { listSources, type ListedSource } from "./code-wiki-store.js";

export interface RefreshSummary {
  readonly changed: readonly string[];
  readonly added: readonly string[];
  readonly removed: readonly string[];
}

export interface RefreshResult {
  readonly state: CodeWikiState;
  readonly summary: RefreshSummary;
}

export interface RefreshOptions {
  readonly now: number;
  readonly fileVisible?: (path: string) => boolean;
}

const sameStamp = (saved: FileStamp | undefined, seen: FileStamp): boolean =>
  !!saved && saved.mtime === seen.mtime && saved.size === seen.size;

const readWhole = (state: CodeWikiState, root: string): boolean => state.queries.includes(`${root || "."}: (tutto)`);

const filesIn = (state: CodeWikiState): Set<string> => new Set(state.nodes.filter((node) => node.kind === "file").map((node) => node.id));

function readSources(paths: readonly string[], listed: ReadonlyMap<string, ListedSource>): SourceFile[] {
  return paths.flatMap((path) => {
    const item = listed.get(path);
    if (!item) return [];
    try { return [{ path, source: readFileSync(item.full, "utf8"), stamp: item.stamp }]; } catch { return []; }
  });
}

export function withHistory(state: CodeWikiState, fileVisible?: (path: string) => boolean): CodeWikiState {
  const history = readHistory(state.base, state.history, fileVisible);
  if (history === state.history) return state;
  const { history: _old, ...rest } = state;
  return { ...rest, ...(history ? { history } : {}), revision: state.revision + 1 };
}

export function refreshState(state: CodeWikiState, options: RefreshOptions): RefreshResult | undefined {
  const plan = planFor(state.read);
  const changed: string[] = [];
  const added: string[] = [];
  const removed: string[] = [];
  let next = state;
  for (const root of state.roots) {
    const listed = listSources(root ? join(state.base, root) : state.base, {
      plan, prefix: root, ...(options.fileVisible ? { fileVisible: options.fileVisible } : {}),
    });
    const current = new Map(listed.files.map((file) => [root ? `${root}/${file.path}` : file.path, file]));
    const known = filesIn(next);
    const mine = [...known].filter((file) => underRoot(file, root));
    const gone = listed.truncated ? [] : mine.filter((file) => !current.has(file));
    const fresh = readWhole(state, root) && !listed.truncated ? [...current.keys()].filter((file) => !known.has(file)) : [];
    const edited = mine.filter((file) => current.has(file) && !sameStamp(state.stamps?.[file], current.get(file)!.stamp));
    if (gone.length) next = removeFiles(next, new Set(gone), options.now);
    const reread = fresh.length ? [...mine.filter((file) => current.has(file)), ...fresh] : edited;
    if (reread.length) {
      const files = readSources(reread, current);
      const build = buildCodeMap(files, { knownFiles: new Set([...filesIn(next), ...fresh]), plan, symbols: state.symbols ?? "exported" });
      next = applyBuild(next, build, {
        root, merge: true, query: "", truncated: state.truncated, now: options.now, stamps: stampsOf(files), refresh: true,
      });
    }
    changed.push(...edited);
    added.push(...fresh);
    removed.push(...gone);
  }
  next = withHistory(next, options.fileVisible);
  if (next === state) return undefined;
  return { state: next, summary: { changed, added, removed } };
}

export function refreshLine(summary: RefreshSummary): string | undefined {
  const parts = [
    summary.changed.length ? `${summary.changed.length} cambiati` : "",
    summary.added.length ? `${summary.added.length} nuovi` : "",
    summary.removed.length ? `${summary.removed.length} tolti` : "",
  ].filter(Boolean);
  if (!parts.length) return undefined;
  const sample = [...summary.changed, ...summary.added, ...summary.removed].slice(0, 5);
  return `mappa aggiornata da sola: file ${parts.join(", ")} (${sample.join(", ")}${sample.length < summary.changed.length + summary.added.length + summary.removed.length ? ", ..." : ""})`;
}
