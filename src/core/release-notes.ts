import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { talosConfigDir } from "./env-paths.js";
import { offlineMode } from "./offline.js";
import { githubReader, parseUpdateVersion, TALOS_REPOSITORY } from "./update-check.js";
import type { UpdateRunner } from "./update-process.js";

export interface ReleaseNote { readonly tag: string; readonly version: string; readonly name: string; readonly body: string; readonly publishedAt: string }

const RELEASES_PATH = `repos/${TALOS_REPOSITORY}/releases?per_page=50`;
const seenFile = (env: NodeJS.ProcessEnv) => join(talosConfigDir(env), "changelog-seen.json");

export function parseReleaseNotes(data: unknown): readonly ReleaseNote[] {
  if (!Array.isArray(data)) return [];
  return data.flatMap((row): ReleaseNote[] => {
    if (!row || typeof row !== "object") return [];
    const release = row as Record<string, unknown>, version = parseUpdateVersion(release["tag_name"]);
    if (release["draft"] !== false || release["prerelease"] === true || !version || version.prerelease) return [];
    return [{ tag: String(release["tag_name"]), version: version.version, name: typeof release["name"] === "string" && release["name"].trim() ? release["name"].trim().slice(0, 200) : String(release["tag_name"]),
      body: typeof release["body"] === "string" ? release["body"].slice(0, 20_000) : "", publishedAt: typeof release["published_at"] === "string" ? release["published_at"].slice(0, 10) : "" }];
  }).sort((a, b) => compareVersions(b.version, a.version));
}

export function compareVersions(a: string, b: string): number {
  const left = parseUpdateVersion(a)?.core ?? [], right = parseUpdateVersion(b)?.core ?? [];
  for (let index = 0; index < 3; index++) { const x = left[index] ?? 0n, y = right[index] ?? 0n; if (x !== y) return x > y ? 1 : -1; }
  return 0;
}

export function selectReleaseNotes(notes: readonly ReleaseNote[], options: { readonly currentVersion: string; readonly seenVersion?: string | null; readonly query?: string }): readonly ReleaseNote[] {
  const query = options.query?.trim().toLowerCase();
  if (query) return notes.filter(note => `${note.name}\n${note.body}`.toLowerCase().includes(query) || note.version === query.replace(/^v/, ""));
  const upper = notes.filter(note => compareVersions(note.version, options.currentVersion) <= 0);
  const since = options.seenVersion && parseUpdateVersion(options.seenVersion) ? options.seenVersion : null;
  const fresh = since ? upper.filter(note => compareVersions(note.version, since) > 0) : [];
  return fresh.length ? fresh : upper.slice(0, 1);
}

export function readSeenVersion(env: NodeJS.ProcessEnv): string | null {
  try { const value: unknown = JSON.parse(readFileSync(seenFile(env), "utf8"))?.version; return typeof value === "string" && parseUpdateVersion(value) ? value : null; } catch { return null; }
}

export function writeSeenVersion(env: NodeJS.ProcessEnv, version: string): void {
  if (!parseUpdateVersion(version)) return;
  try {
    const file = seenFile(env), temporary = `${file}.${process.pid}.tmp`;
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    writeFileSync(temporary, JSON.stringify({ version }) + "\n", { mode: 0o600 });
    renameSync(temporary, file);
  } catch { }
}

export async function fetchReleaseNotes(options: { readonly env: NodeJS.ProcessEnv; readonly cwd: string; readonly timeoutMs?: number; readonly fetch?: typeof fetch; readonly run?: UpdateRunner }): Promise<readonly ReleaseNote[] | null> {
  if (offlineMode(options.env)) return null;
  const data = await githubReader({ ...options, timeoutMs: options.timeoutMs ?? 6_000 })(RELEASES_PATH);
  return data === null ? null : parseReleaseNotes(data);
}
