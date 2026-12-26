import { spawn } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { internalEnvironment } from "../core/internal-env.js";


export interface GitResult {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
}

export interface CommitAllResult {
  readonly ok: boolean;
  readonly committed: boolean;
  readonly clean: boolean;
  readonly note: string;
}

export interface BaseBranchCheck {
  readonly ok: boolean;
  readonly current: string | null;
  readonly note: string;
}

export function runGit(cwd: string, args: readonly string[], signal?: AbortSignal): Promise<GitResult> {
  return new Promise((resolve) => {
    let stdout = "";
    let stderr = "";
    let child: ReturnType<typeof spawn>;
    try {
      child = spawn("git", args, { cwd, windowsHide: true, env: internalEnvironment() });
    } catch (err) {
      resolve({ code: -1, stdout: "", stderr: String(err) });
      return;
    }
    child.stdout?.on("data", (d: Buffer) => { stdout += d.toString("utf8"); });
    child.stderr?.on("data", (d: Buffer) => { stderr += d.toString("utf8"); });
    const onAbort = () => { try { child.kill(); } catch { } };
    const finish = (code: number) => { signal?.removeEventListener("abort", onAbort); resolve({ code, stdout: stdout.trim(), stderr: stderr.trim() }); };
    child.on("error", (err) => { stderr += String(err); finish(-1); });
    child.on("close", (code) => finish(code ?? -1));
    if (signal) {
      if (signal.aborted) onAbort();
      else signal.addEventListener("abort", onAbort, { once: true });
    }
  });
}

export function worktreeMode(env: NodeJS.ProcessEnv): boolean {
  const v = (env["TALOS_KINGDOM_WORKTREE"] ?? "").trim().toLowerCase();
  return v === "1" || v === "on" || v === "true" || v === "yes";
}

export async function isGitRepo(cwd: string): Promise<boolean> {
  const r = await runGit(cwd, ["rev-parse", "--is-inside-work-tree"]);
  return r.code === 0 && r.stdout.startsWith("true");
}

export async function repoRoot(cwd: string): Promise<string | null> {
  const r = await runGit(cwd, ["rev-parse", "--show-toplevel"]);
  return r.code === 0 && r.stdout ? r.stdout.trim() : null;
}

export async function currentBranch(cwd: string, signal?: AbortSignal): Promise<string | null> {
  const r = await runGit(cwd, ["rev-parse", "--abbrev-ref", "HEAD"], signal);
  if (r.code !== 0) return null;
  const b = r.stdout.trim();
  return b && b !== "HEAD" ? b : null;
}

export async function resolveBaseBranch(
  cwd: string,
  env: NodeJS.ProcessEnv,
  explicit?: string,
): Promise<string | null> {
  const e = (explicit ?? env["TALOS_KINGDOM_BASE_BRANCH"] ?? "").trim();
  if (e) return e;
  return currentBranch(cwd);
}

export async function verifyBaseBranch(
  root: string,
  base: string,
  signal?: AbortSignal,
): Promise<BaseBranchCheck> {
  const ref = await runGit(root, ["show-ref", "--verify", "--quiet", `refs/heads/${base}`], signal);
  if (ref.code !== 0) {
    return {
      ok: false,
      current: await currentBranch(root, signal),
      note: `ramo base locale "${base}" non trovato; crealo o seleziona un ramo locale esistente`,
    };
  }

  const current = await currentBranch(root, signal);
  if (current !== base) {
    return {
      ok: false,
      current,
      note: `ramo base atteso "${base}", ma il repo principale e' su "${current ?? "HEAD staccato"}"; esegui git switch ${base} e riprova il merge`,
    };
  }

  const mergeHead = await runGit(root, ["rev-parse", "-q", "--verify", "MERGE_HEAD"], signal);
  if (mergeHead.code === 0) {
    return {
      ok: false,
      current,
      note: `il ramo base "${base}" ha gia' un merge in corso; completalo o annullalo prima di integrare i collaboratori`,
    };
  }
  return { ok: true, current, note: `ramo base verificato: ${base}` };
}

export function sanitizeRef(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9._-]+/g, "-").replace(/^[-.]+|[-.]+$/g, "").slice(0, 40) || "x";
}

export function vassalBranchName(kingdomId: string, slug: string): string {
  return `talos/${sanitizeRef(kingdomId)}/${sanitizeRef(slug)}`;
}

export function worktreeDir(kingdomId: string, slug: string): string {
  return join(tmpdir(), "talos-wt", sanitizeRef(kingdomId), sanitizeRef(slug));
}

export async function addWorktree(
  root: string,
  dir: string,
  branch: string,
  base: string,
  signal?: AbortSignal,
): Promise<GitResult> {
  return runGit(root, ["worktree", "add", "-b", branch, dir, base], signal);
}

export async function commitAll(dir: string, message: string, signal?: AbortSignal): Promise<CommitAllResult> {
  const add = await runGit(dir, ["add", "-A"], signal);
  if (add.code !== 0) {
    return { ok: false, committed: false, clean: false, note: gitFailure("git add", add) };
  }
  const status = await runGit(dir, ["status", "--porcelain"], signal);
  if (status.code !== 0) {
    return { ok: false, committed: false, clean: false, note: gitFailure("git status", status) };
  }
  if (!status.stdout.trim()) return { ok: true, committed: false, clean: true, note: "worktree gia' pulito" };

  const r = await runGit(dir, ["commit", "-m", message], signal);
  if (r.code !== 0) {
    return { ok: false, committed: false, clean: false, note: gitFailure("git commit", r) };
  }

  const after = await runGit(dir, ["status", "--porcelain"], signal);
  if (after.code !== 0) {
    return { ok: false, committed: true, clean: false, note: gitFailure("verifica dopo il commit", after) };
  }
  if (after.stdout.trim()) {
    return {
      ok: false,
      committed: true,
      clean: false,
      note: `commit creato, ma restano modifiche non salvate: ${after.stdout.split(/\r?\n/).slice(0, 4).join(", ")}`,
    };
  }
  return { ok: true, committed: true, clean: true, note: "commit creato e worktree pulito" };
}

export interface MergeResult {
  readonly ok: boolean;
  readonly conflict: boolean;
  readonly note: string;
  readonly integrated?: boolean;
}

export async function mergeBack(
  root: string,
  base: string,
  branch: string,
  message: string,
  signal?: AbortSignal,
): Promise<MergeResult> {
  const target = await verifyBaseBranch(root, base, signal);
  if (!target.ok) return { ok: false, conflict: false, integrated: false, note: target.note };

  const r = await runGit(root, ["merge", "--no-ff", "-m", message, branch], signal);
  if (r.code === 0) {
    const ancestor = await runGit(root, ["merge-base", "--is-ancestor", branch, base], signal);
    if (ancestor.code === 0) return { ok: true, conflict: false, integrated: true, note: `merge verificato in ${base}` };
    return {
      ok: false,
      conflict: false,
      integrated: false,
      note: `git merge e' terminato, ma non e' stato possibile verificare ${branch} come antenato di ${base}; ramo e worktree conservati`,
    };
  }

  const out = `${r.stdout}\n${r.stderr}`;
  const mergeHead = await runGit(root, ["rev-parse", "-q", "--verify", "MERGE_HEAD"], signal);
  const conflict = mergeHead.code === 0 || /conflict/i.test(out);
  let abortNote = "";
  if (mergeHead.code === 0) {
    const aborted = await runGit(root, ["merge", "--abort"], signal);
    abortNote = aborted.code === 0
      ? "; merge parziale annullato"
      : `; ATTENZIONE: git merge --abort fallito (${gitFailure("merge abort", aborted)})`;
  }
  return {
    ok: false,
    conflict,
    integrated: false,
    note: `${(out.trim() || "merge fallito").slice(0, 360)}${abortNote}`,
  };
}

export function removeWorktree(root: string, dir: string, signal?: AbortSignal): Promise<GitResult> {
  return runGit(root, ["worktree", "remove", dir], signal);
}

export function deleteBranch(root: string, branch: string, signal?: AbortSignal): Promise<GitResult> {
  return runGit(root, ["branch", "-d", branch], signal);
}

export async function revParse(cwd: string, ref: string, signal?: AbortSignal): Promise<string | null> {
  const r = await runGit(cwd, ["rev-parse", ref], signal);
  return r.code === 0 ? r.stdout.trim() : null;
}

function gitFailure(step: string, result: GitResult): string {
  const detail = (result.stderr || result.stdout || `uscita ${result.code}`).trim();
  return `${step} fallito: ${detail.slice(0, 360)}`;
}
