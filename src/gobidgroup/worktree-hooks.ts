import { existsSync, lstatSync, realpathSync, mkdirSync, statSync } from "node:fs";
import { isAbsolute, resolve, join, dirname } from "node:path";
import { createHash } from "node:crypto";
import { readConfigObject, updateConfigObject } from "../core/config-storage.js";
import type { HookHost } from "../hooks/scoped.js";
import type { ToolContext } from "../core/types.js";
import { addWorktree, removeWorktree, runGit, type GitResult } from "./worktree.js";
import {createCustomWorktree,hasCustomWorktree,removeCustomWorktree} from './custom-worktree.js';

interface Options { root: string; dir: string; branch: string; base: string; host: HookHost; signal: AbortSignal; confirm: ToolContext["confirm"];backend?:'git'|'hook' }
const failedGit = (reason: unknown): GitResult => ({ code: 1, stdout: "", stderr: String(reason) });
async function worktreeRecordFile(root: string, dir: string): Promise<string> {
  const git = await runGit(root, ["rev-parse", "--git-common-dir"]);
  if (git.code) throw new Error("Repository worktree non disponibile");
  const id = createHash("sha256").update(resolve(dir)).digest("hex");
  const file = join(resolve(root, git.stdout), "talos-worktrees", id + ".json");
  for (let path = file; ; path = dirname(path)) { if (existsSync(path) && lstatSync(path).isSymbolicLink()) throw new Error("Symlink nel registro ownership worktree"); if (dirname(path) === path) break; }
  return file;
}
function canonicalWorktree(path: string): string {
  if (!isAbsolute(path) || /[\x00-\x1f\x7f]/.test(path)) throw new Error("Percorso worktree non valido");
  const full = realpathSync.native(path);
  if (lstatSync(path).isSymbolicLink() || full !== resolve(path)) throw new Error("Worktree con symlink non autorizzato");
  return full;
}
export async function createHookWorktree(opts: Options): Promise<GitResult & { dir: string;backend?:'git'|'hook' }> {
  if(opts.backend==='hook'||(await runGit(opts.root,['rev-parse','--git-common-dir'],opts.signal)).code!==0)return createCustomWorktree(opts);
  let dir = opts.dir;
  try {
    opts.signal.throwIfAborted();
    if (existsSync(dir)) throw new Error("Il percorso worktree esiste già: conservato per recupero");
    const before = await runGit(opts.root, ["worktree", "list", "--porcelain"], opts.signal);
    if (before.code) throw new Error(before.stderr);
    const outcomes = await opts.host.emit("lifecycle", { event: "WorktreeCreate", data: { name: opts.branch, branch: opts.branch, base: opts.base, worktree_path: dir }, signal: opts.signal });
    const blocked = outcomes.find(outcome => outcome.block);
    if (blocked) throw new Error(blocked.reason ?? "WorktreeCreate fallito");
    const paths = [...new Set(outcomes.flatMap(outcome => outcome.worktreePath ? [outcome.worktreePath] : []))];
    if (paths.length > 1) throw new Error("Gli hook hanno restituito worktree diversi");
    if (!paths.length && outcomes.some(outcome => outcome.worktreeHandled)) throw new Error("WorktreeCreate non ha restituito un percorso: nessun fallback implicito");
    if (paths[0]) {
      dir = canonicalWorktree(paths[0]);
      if (before.stdout.split("\n").includes("worktree " + dir)) throw new Error("Worktree preesistente: ownership rifiutata");
      if (dir !== resolve(opts.dir) && !await opts.confirm("git worktree", "L’hook ha creato un worktree alternativo: " + dir, opts.signal)) throw new Error("Percorso alternativo non autorizzato; conservato per recupero");
      opts.signal.throwIfAborted(); canonicalWorktree(dir);
      const branch = await runGit(dir, ["symbolic-ref", "--short", "HEAD"], opts.signal);
      const common = await runGit(dir, ["rev-parse", "--git-common-dir"], opts.signal);
      if (branch.code || branch.stdout !== opts.branch || common.code || realpathSync.native(resolve(dir, common.stdout)) !== realpathSync.native(resolve(opts.root, (await runGit(opts.root, ["rev-parse", "--git-common-dir"], opts.signal)).stdout))) throw new Error("Worktree hook non appartenente al repository e ramo richiesti; conservato");
    } else {
      const result = await addWorktree(opts.root, dir, opts.branch, opts.base, opts.signal);
      if (result.code) return { ...result, dir };
      dir = canonicalWorktree(dir);
    }
    const file = await worktreeRecordFile(opts.root, dir);
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    const identity = statSync(dir);
    updateConfigObject(file, previous => { if (previous["owned"] === true) throw new Error("Ownership worktree già registrata"); return { owned: true, root: realpathSync.native(opts.root), dir, branch: opts.branch, dev: identity.dev, ino: identity.ino, source: paths.length ? "hook" : "git", createdAt: new Date().toISOString() }; });
    return { code: 0, stdout: dir, stderr: "", dir };
  } catch (error) { return { ...failedGit(error), dir }; }
}
export async function removeHookWorktree(root: string, dir: string, host: HookHost, signal: AbortSignal): Promise<GitResult> {
  try {
    if(hasCustomWorktree(root,dir))return removeCustomWorktree(root,dir,host,signal);
    const file = await worktreeRecordFile(root, dir), record = readConfigObject(file);
    if (record["owned"] !== true || record["dir"] !== resolve(dir) || record["root"] !== realpathSync.native(root)) throw new Error("Worktree senza ownership Talos: non rimosso");
    canonicalWorktree(dir);
    const identity = statSync(dir), branch = await runGit(dir, ["symbolic-ref", "--short", "HEAD"], signal);
    if (record.dev !== identity.dev || record.ino !== identity.ino || branch.code || record.branch !== branch.stdout) throw new Error("Identità o ramo del worktree cambiati: cleanup rifiutato");
    const status = await runGit(dir, ["status", "--porcelain"], signal);
    if (status.code || status.stdout) throw new Error("Worktree non pulito: conservato per recupero");
    const outcomes = await host.emit("lifecycle", { event: "WorktreeRemove", data: { worktree_path: dir, name: record["branch"] }, signal });
    if (outcomes.some(outcome => outcome.block)) throw new Error("WorktreeRemove fallito: ownership e ramo conservati");
    signal.throwIfAborted();
    if (existsSync(dir)) {
      const after = statSync(canonicalWorktree(dir)), currentBranch = await runGit(dir, ["symbolic-ref", "--short", "HEAD"], signal);
      if (after.dev !== record.dev || after.ino !== record.ino || currentBranch.code || currentBranch.stdout !== record.branch) throw new Error("Worktree cambiato durante l’hook: risorse conservate");
    }
    const result = existsSync(dir) ? await removeWorktree(root, canonicalWorktree(dir), signal) : { code: 0, stdout: "", stderr: "" };
    if (!result.code) updateConfigObject(file, previous => ({ ...previous, owned: false, removedAt: new Date().toISOString() }));
    return result;
  } catch (error) { return failedGit(error); }
}
