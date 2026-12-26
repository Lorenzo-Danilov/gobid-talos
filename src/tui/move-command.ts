import { existsSync } from "node:fs";
import { bootstrap, type Harness } from "../core/bootstrap.js";
import { buildConfig } from "../core/config.js";
import { isInside } from "../core/path-inside.js";
import { copySessionTo } from "../core/session-transfer.js";
import { KeptBackupError } from "../gobidgroup/working-changes-clear.js";
import { planWorktreeMove, prepareWorktreeMove, type MovePlan } from "../gobidgroup/worktree-move.js";
import { isolatedAgentRoots } from "../gobidgroup/agent-worktree-directory.js";
import { tr } from "./i18n.js";

export type MoveChoice = "move" | "copy";

export interface MoveChatOptions {
  readonly harness: Harness;
  readonly signal: AbortSignal;
  readonly choose: (plan: MovePlan) => Promise<MoveChoice | undefined>;
  readonly confirm: (action: string, detail: string) => Promise<boolean>;
  readonly factory?: typeof bootstrap;
}

const message = (error: unknown): string => error instanceof Error ? error.message : String(error);

function movedRoots(harness: Harness, root: string, dir: string, cwd: string): readonly string[] {
  const roots = harness.fsRoots.filter(existsSync);
  return roots.length ? isolatedAgentRoots(root, dir, harness.config.cwd, roots).filter(path => !isInside(cwd, path)) : [];
}

function keepChatSettings(from: Harness, to: Harness): void {
  const { permMode, effort, fast, vibeMode, advisorModel, fallbackModel } = from.config;
  to.config = { ...to.config, effort, fast, vibeMode, advisorModel, fallbackModel, ...(permMode === "bypassPermissions" ? {} : { permMode }) };
}

function noteNewFolder(harness: Harness, before: string, choice: MoveChoice): void {
  const files = choice === "move" ? "The uncommitted changes were moved there too." : "The uncommitted changes were copied there; the previous folder still has its own copy.";
  harness.session.append({ role: "user", origin: { kind: "system" }, isMeta: true, visibility: "hidden", content: [{ type: "text",
    text: `[SYSTEM_EVENT] The user moved this chat to a new git worktree. Working folder: ${harness.config.cwd} (before: ${before}). ${files} Files ignored by git stayed in the previous folder. Use the new folder from now on.` }] });
}

export async function moveChat(name: string, options: MoveChatOptions): Promise<Harness | undefined> {
  const { harness, signal } = options, before = harness.config.cwd, conversation = harness.session;
  const plan = await planWorktreeMove(before, name || conversation.name || "chat", signal);
  const choice = await options.choose(plan);
  if (!choice) return undefined;
  signal.throwIfAborted();
  const prepared = await prepareWorktreeMove(plan, { host: harness.host, confirm: options.confirm, signal });
  let undoSession = (): void => {}, replacement: Harness | undefined;
  try {
    const transfer = copySessionTo(harness.config.sessionDir, buildConfig({ cwd: prepared.cwd, env: harness.env }).sessionDir, conversation.id);
    undoSession = transfer.undo;
    const fsRoots = movedRoots(harness, prepared.root, prepared.dir, prepared.cwd), create = options.factory ?? bootstrap;
    let opening = true;
    replacement = await harness.openWorkspace(prepared.cwd, async (action, detail) => opening || options.confirm(action, detail), signal, next => {
      opening = false;
      return create({ ...next, fsRoots, model: harness.config.model, ...(conversation.head ? { sessionId: conversation.id } : {}) });
    });
    keepChatSettings(harness, replacement);
    signal.throwIfAborted();
    if (replacement.session.head) noteNewFolder(replacement, before, choice);
    if (choice === "move") await prepared.clearSource();
    if (choice === "move" && transfer.moved) try { conversation.setArchived(true); } catch { }
    return replacement;
  } catch (error) {
    replacement?.dispose?.();
    undoSession();
    if (error instanceof KeptBackupError) throw error;
    await prepared.discard().catch(failure => { throw new Error(`${message(error)}. ${message(failure)}`); });
    throw new Error(tr("Chat non spostata, la cartella è rimasta com'era: {reason}", "Chat not moved, the folder is as it was: {reason}", { reason: message(error) }), { cause: error });
  }
}

export function moveChoices(plan: MovePlan): { readonly hint: string; readonly options: readonly { readonly label: string; readonly detail: string; readonly value: MoveChoice | undefined }[] } {
  const count = plan.changes.paths.length;
  const cancel = { label: tr("Annulla", "Cancel"), detail: tr("Resta in questa cartella", "Stay in this folder"), value: undefined };
  const left = plan.changes.nested.length ? " · " + tr("Restano qui i progetti git annidati: {names}", "Nested git projects stay here: {names}", { names: plan.changes.nested.slice(0, 3).join(", ") }) : "";
  const hint = tr("Nuova cartella: {dir} · ramo {branch}", "New folder: {dir} · branch {branch}", { dir: plan.dir, branch: plan.branch })
    + " · " + tr("I file ignorati da git, come .env e node_modules, restano qui", "Files ignored by git, such as .env and node_modules, stay here") + left;
  if (!count) return { hint, options: [{ label: tr("Sposta la chat", "Move the chat"), detail: tr("Non ci sono modifiche da portare", "There are no changes to bring along"), value: "move" }, cancel] };
  return { hint, options: [
    { label: tr("Sposta chat e modifiche", "Move chat and changes"), detail: tr("{count} file passano nella nuova cartella; qui torna l'ultimo commit", "{count} files go to the new folder; this one returns to the last commit", { count }), value: "move" },
    { label: tr("Copia le modifiche", "Copy the changes"), detail: tr("{count} file restano anche qui", "{count} files stay here too", { count }), value: "copy" },
    cancel,
  ] };
}
