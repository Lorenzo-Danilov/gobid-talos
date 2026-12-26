import { existsSync } from "node:fs";
import { chmod, mkdir, rmdir } from "node:fs/promises";
import { basename, dirname, join, relative } from "node:path";
import { realpathSync } from "node:fs";
import { interfaceText as tr } from "../core/translator.js";
import type { ToolContext } from "../core/types.js";
import type { HookHost } from "../hooks/scoped.js";
import { gitOutput } from "./git-bytes.js";
import { clearWorkingChanges } from "./working-changes-clear.js";
import { copyWorkingChanges, parentFolders } from "./working-changes-copy.js";
import { readWorkingChanges, sameWorkingChanges, type WorkingChanges } from "./working-changes.js";
import { createHookWorktree, removeHookWorktree } from "./worktree-hooks.js";
import { deleteBranch, repoRoot, revParse, runGit, sanitizeRef } from "./worktree.js";

export interface MovePlan {
  readonly root: string;
  readonly cwd: string;
  readonly dir: string;
  readonly branch: string;
  readonly changes: WorkingChanges;
}

export interface PreparedMove {
  readonly root: string;
  readonly dir: string;
  readonly cwd: string;
  clearSource(): Promise<void>;
  discard(): Promise<void>;
}

export async function planWorktreeMove(cwd: string, name: string, signal: AbortSignal): Promise<MovePlan> {
  if (["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE"].some(key => process.env[key]))
    throw new Error(tr("Git è impostato su un'altra cartella (GIT_DIR): riapri Talos senza quella variabile", "Git points to another folder (GIT_DIR): reopen Talos without that variable"));
  const root = await repoRoot(cwd);
  if (!root) throw new Error(tr("Questa cartella non è un progetto git", "This folder is not a git project"));
  if (!await revParse(root, "HEAD", signal)) throw new Error(tr("Serve almeno un commit prima di spostare la chat", "At least one commit is needed before moving the chat"));
  const slug = sanitizeRef(name), folder = join(dirname(root), basename(root) + "-worktrees");
  for (let attempt = 1; ; attempt++) {
    const id = attempt === 1 ? slug : `${slug}-${attempt}`, dir = join(folder, id), branch = "talos/" + id;
    const taken = existsSync(dir) || (await runGit(root, ["show-ref", "--verify", "--quiet", "refs/heads/" + branch], signal)).code === 0;
    signal.throwIfAborted();
    if (!taken) return { root, cwd: realpathSync.native(cwd), dir, branch, changes: await readWorkingChanges(root, signal) };
  }
}

export async function prepareWorktreeMove(plan: MovePlan, options: { readonly host: HookHost; readonly confirm: ToolContext["confirm"]; readonly signal: AbortSignal }): Promise<PreparedMove> {
  const { root, changes, branch } = plan, { host, confirm, signal } = options;
  const parent = dirname(plan.dir), newParent = !existsSync(parent);
  const created = await createHookWorktree({ root, dir: plan.dir, branch, base: changes.head, host, signal, confirm });
  if (created.code !== 0) {
    if (!existsSync(plan.dir)) await deleteBranch(root, branch);
    throw new Error(tr("Nuova cartella non creata: {reason}", "New folder not created: {reason}", { reason: created.stderr.slice(0, 360) }));
  }
  const dir = created.dir;
  const discard = async (): Promise<void> => {
    for (const folder of new Set(changes.paths.flatMap(item => ["", ...[...parentFolders(item.path)].reverse()]))) await chmod(join(dir, folder), 0o700).catch(() => {});
    await gitOutput(dir, ["reset", "-q", "--hard", changes.head]);
    await gitOutput(dir, ["clean", "-ffdq"]);
    const removed = await removeHookWorktree(root, dir, host, new AbortController().signal);
    if (removed.code !== 0) throw new Error(tr("Copia rimasta in {dir}: {reason}", "Copy left in {dir}: {reason}", { dir, reason: removed.stderr.slice(0, 360) }));
    await deleteBranch(root, branch);
    if (newParent) await rmdir(parent).catch(() => {});
  };
  try {
    await copyWorkingChanges(root, dir, changes, signal);
    if (!sameWorkingChanges(changes, await readWorkingChanges(dir, signal)))
      throw new Error(tr("La copia non è uguale all'originale", "The copy does not match the original"));
    if (!sameWorkingChanges(changes, await readWorkingChanges(root, signal)))
      throw new Error(tr("I file sono cambiati durante lo spostamento: riprova", "The files changed during the move: try again"));
    const cwd = join(dir, relative(root, plan.cwd));
    await mkdir(cwd, { recursive: true });
    return { root, dir, cwd, discard, clearSource: () => clearWorkingChanges(root, changes, plan.cwd) };
  } catch (error) {
    await discard().catch(failure => { throw new Error(`${error instanceof Error ? error.message : String(error)}. ${failure instanceof Error ? failure.message : String(failure)}`); });
    throw error;
  }
}
