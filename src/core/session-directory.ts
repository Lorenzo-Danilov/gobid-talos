import { readdirSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { buildConfig } from "./config.js";
import { defaultSessionDir, projectStateDir } from "./env-paths.js";
import { knownProjectFolders } from "./project-folders.js";
import { redactSecrets } from "./secrets.js";
import { lastSessionModel } from "./session-model-restore.js";
import { listSessions, Session, type SessionSummary } from "./session.js";
import { sanitizeText } from "./text-sanitize.js";

export interface ListedSession {
  readonly id: string;
  readonly title: string;
  readonly cwd: string | null;
  readonly createdAt: string | null;
  readonly updatedAt: string;
  readonly model: string | null;
}

export interface SessionListOptions {
  readonly cwd: string;
  readonly env: NodeJS.ProcessEnv;
  readonly folder?: string;
  readonly limit: number;
}

export interface SessionSource { readonly dir: string; readonly cwd: string | null; readonly changedAt: number }
interface Found { readonly source: SessionSource; readonly summary: SessionSummary }

const CUT_SECRET = /(^|[\s"'=:])(?:sk-|rk-|sk_|rk_|pk_|gh[pousr]_|github_pat_|AKIA|xox[abprs]-|AIza|eyJ)[A-Za-z0-9_.-]{8,}(?=\W*$)/;
const FIRST_SESSION_AT = Date.UTC(2020, 0, 1);

export function shareableTitle(value: string): string {
  return redactSecrets(sanitizeText(value.replace(/\s+/g, " "))).replace(CUT_SECRET, "$1...").trim();
}

function lastChange(dir: string): number {
  let latest = 0;
  try {
    for (const name of readdirSync(dir)) {
      if (!name.endsWith(".jsonl") || name.startsWith(".")) continue;
      try { latest = Math.max(latest, statSync(join(dir, name)).mtimeMs); } catch { }
    }
  } catch { }
  return latest;
}

export function sessionSources(options: Omit<SessionListOptions, "limit">): readonly SessionSource[] {
  const folder = resolve(options.cwd, options.folder ?? ".");
  const active = resolve(buildConfig({ cwd: folder, env: options.env }).sessionDir);
  const standard = active === defaultSessionDir(folder, options.env);
  const current = { dir: active, cwd: standard ? folder : null };
  if (options.folder !== undefined) return [{ ...current, changedAt: lastChange(active) }];
  const projects = dirname(projectStateDir(folder, options.env)), folders = knownProjectFolders(options.env);
  let names: readonly string[] = [];
  try { names = readdirSync(projects); } catch { }
  const others = names.map(name => ({ dir: join(projects, name, "sessions"), cwd: folders.get(name) ?? null })).filter(source => source.dir !== active);
  return [current, ...others].map(source => ({ ...source, changedAt: lastChange(source.dir) }))
    .filter(source => source.changedAt > 0).sort((a, b) => b.changedAt - a.changedAt);
}

function createdAt(dir: string, id: string, updatedAt: number): string | null {
  const stamp = Number.parseInt(/^s-([a-z0-9]+)-/.exec(id)?.[1] ?? "", 36);
  if (stamp >= FIRST_SESSION_AT && stamp <= updatedAt) return new Date(stamp).toISOString();
  try {
    const first = Session.load(dir, id, { cold: true }).nodeChain()[0]?.ts;
    return first === undefined ? null : new Date(first).toISOString();
  } catch { return null; }
}

export function listStoredSessions(options: SessionListOptions): readonly ListedSession[] {
  let found: readonly Found[] = [];
  for (const source of sessionSources(options)) {
    const oldestShown = found[options.limit - 1];
    if (oldestShown && oldestShown.summary.updatedAt >= source.changedAt) break;
    const added = listSessions(source.dir).filter(summary => summary.messages > 0).map(summary => ({ source, summary }));
    found = [...found, ...added].sort((a, b) => b.summary.updatedAt - a.summary.updatedAt).slice(0, options.limit);
  }
  return found.map(({ source, summary }) => ({
    id: summary.id,
    title: shareableTitle(summary.name ?? summary.preview),
    cwd: source.cwd,
    createdAt: createdAt(source.dir, summary.id, summary.updatedAt),
    updatedAt: new Date(summary.updatedAt).toISOString(),
    model: lastSessionModel(source.dir, summary.id) ?? null,
  }));
}
