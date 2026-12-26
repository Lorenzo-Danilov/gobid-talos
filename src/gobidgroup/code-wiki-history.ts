import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { internalEnvironment } from "../core/internal-env.js";
import { containsSecret } from "../core/project-memory.js";
import { normalizeCandidate, type ContextCandidate } from "./context-candidate.js";

export interface HistoryCommit {
  readonly id: string;
  readonly subject: string;
  readonly at: number;
  readonly files: readonly string[];
}

export interface CodeHistory {
  readonly head: string;
  readonly base: string;
  readonly commits: readonly HistoryCommit[];
}

const MAX_COMMITS = 2000;
const MAX_FILES_PER_COMMIT = 20;
const GIT_TIMEOUT_MS = 5_000;
const COMMIT_PREFIX = "commit:";
const RECORD = "\u001e", FIELD = "\u001f";

function git(cwd: string, args: readonly string[]): string | undefined {
  try {
    return execFileSync("git", ["-c", "core.quotepath=off", "-c", "core.fsmonitor=false", "-c", "log.showSignature=false", ...args], {
      cwd, encoding: "utf8", timeout: GIT_TIMEOUT_MS, maxBuffer: 32 * 1024 * 1024, windowsHide: true, stdio: ["ignore", "pipe", "ignore"],
      env: internalEnvironment(process.env, { GIT_OPTIONAL_LOCKS: "0", GIT_NO_LAZY_FETCH: "1", GIT_TERMINAL_PROMPT: "0" }),
    });
  } catch { return undefined; }
}

function cleanSubject(subject: string): string {
  return subject.replace(/\(#\d+\)|#\d+/g, "").replace(/^\w+(?:\(([^)]*)\))?!?:/, (_match, scope?: string) => scope ?? "").replace(/\s+/g, " ").trim();
}

function parseCommit(record: string, base: string, visible?: (path: string) => boolean): HistoryCommit[] {
  const [head = "", ...paths] = record.split("\n");
  const [id = "", seconds = "", raw = ""] = head.split(FIELD);
  const subject = cleanSubject(raw);
  const files = paths.filter(Boolean);
  if (!id || !subject || !files.length || files.length > MAX_FILES_PER_COMMIT || containsSecret(raw)) return [];
  const shown = visible ? files.filter((file) => visible(join(base, file))) : files;
  return shown.length ? [{ id, subject, at: Number(seconds) * 1000 || 0, files: shown }] : [];
}

export function readHistory(base: string, previous?: CodeHistory, visible?: (path: string) => boolean): CodeHistory | undefined {
  const head = git(base, ["rev-parse", "--verify", "--quiet", "HEAD"])?.trim();
  if (!head) return undefined;
  if (previous?.head === head && previous.base === base) return previous;
  const log = git(base, ["log", "--no-merges", "-n", String(MAX_COMMITS), "--no-ext-diff", "--no-textconv", "--no-color", "--name-only", "--relative",
    `--format=${RECORD}%h${FIELD}%ct${FIELD}%s`, "--", "."]);
  return { head, base, commits: (log ?? "").split(RECORD).flatMap((record) => parseCommit(record, base, visible)) };
}

export function isCommitId(id: string): boolean { return id.startsWith(COMMIT_PREFIX); }

export function historyCandidates(history: CodeHistory | undefined, base: string, known: ReadonlySet<string>): ContextCandidate[] {
  if (history?.base !== base) return [];
  return history.commits.flatMap((commit) => {
    const links = commit.files.filter((file) => known.has(file));
    return links.length ? [normalizeCandidate({
      id: `${COMMIT_PREFIX}${commit.id}`, kind: "event", domain: "history", subject: commit.subject, summary: "", body: "",
      links, createdAt: commit.at, trust: "low",
    })] : [];
  });
}
