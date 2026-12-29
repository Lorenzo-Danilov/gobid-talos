import { errorText } from "../core/values.js";
import { chmod, mkdir, mkdtemp, open, readFile, rename, rm, unlink } from "node:fs/promises";
import { join } from "node:path";
import { isInside } from "../core/path-inside.js";
import { interfaceText as tr } from "../core/translator.js";
import { gitOutput } from "./git-bytes.js";
import { parentFolders, removeEmptyFolder } from "./working-changes-copy.js";
import { ABSENT, gitDirectory, pathSignature, pathStat, readWorkingChanges, sameWorkingChanges, type WorkingChanges } from "./working-changes.js";

const changedMeanwhile = (): Error =>
  new Error(tr("I file sono cambiati durante lo spostamento: riprova", "The files changed during the move: try again"));

async function existingFolders(root: string, changes: WorkingChanges): Promise<readonly (readonly [string, number])[]> {
  const modes = new Map<string, number>();
  for (const path of new Set(changes.paths.flatMap(item => [item.path, ...parentFolders(item.path)]))) {
    const stat = await pathStat(join(root, path));
    if (stat?.isDirectory()) modes.set(path, stat.mode & 0o777);
  }
  return [...modes].sort(([a], [b]) => a.length - b.length);
}

async function writeIndex(root: string, bytes: Buffer): Promise<void> {
  const index = join(await gitDirectory(root), "index"), lock = index + ".lock";
  const handle = await open(lock, "wx");
  try { await handle.writeFile(bytes); } finally { await handle.close(); }
  await rename(lock, index);
}

function committedMode(before: number | undefined, now: number): number {
  return before === undefined ? now : now & (before | (before & 0o444) >> 2);
}

export async function clearWorkingChanges(root: string, changes: WorkingChanges, keep: string): Promise<void> {
  if (!sameWorkingChanges(changes, await readWorkingChanges(root))) throw changedMeanwhile();
  if (!changes.paths.length) return;
  const index = await readFile(join(await gitDirectory(root), "index"));
  const committed = changes.paths.filter(item => item.committed).map(item => item.path);
  const indexed = changes.paths.filter(item => item.indexed).map(item => item.path);
  const held = await mkdtemp(join(root, ".talos-move-"));
  const modes = new Map<string, number>(), folders = await existingFolders(root, changes);
  const moved: { readonly path: string; readonly held: string }[] = [];
  let indexReset = false, restoring = false;

  const dropEmpty = async (path: string): Promise<void> => {
    const full = join(root, path);
    if (!isInside(full, keep)) await removeEmptyFolder(full);
  };
  const putBack = async (): Promise<void> => {
    if (restoring) for (const path of committed) {
      const stat = await pathStat(join(root, path));
      if (stat && !stat.isDirectory()) await unlink(join(root, path));
      for (const folder of parentFolders(path)) await removeEmptyFolder(join(root, folder));
    }
    for (const [folder] of folders) await mkdir(join(root, folder), { recursive: true, mode: 0o700 });
    for (const item of moved) await rename(item.held, join(root, item.path));
    for (const [folder, mode] of [...folders].reverse()) await chmod(join(root, folder), mode);
    if (indexReset) await writeIndex(root, index);
    if (!sameWorkingChanges(changes, await readWorkingChanges(root))) throw changedMeanwhile();
  };

  try {
    for (const [position, { path, signature }] of changes.paths.entries()) {
      if (signature === ABSENT) continue;
      const full = join(root, path);
      if (await pathSignature(full) !== signature) throw changedMeanwhile();
      const stat = await pathStat(full);
      if (stat?.isFile()) modes.set(path, stat.mode & 0o777);
      const target = join(held, String(position));
      await rename(full, target);
      moved.push({ path, held: target });
    }
    if (indexed.length) {
      await gitOutput(root, ["reset", "-q", changes.head, "--pathspec-from-file=-", "--pathspec-file-nul"], indexed.join("\0"));
      indexReset = true;
    }
    for (const path of committed) if ((await pathStat(join(root, path)))?.isDirectory()) {
      const below = new Set(moved.filter(item => item.path.startsWith(path + "/")).flatMap(item => parentFolders(item.path)).filter(folder => folder.startsWith(path + "/")));
      for (const folder of [...below].sort((a, b) => b.length - a.length)) await dropEmpty(folder);
      await dropEmpty(path);
    }
    for (const path of committed) for (const place of [path, ...parentFolders(path)]) {
      const stat = await pathStat(join(root, place));
      if (stat && (place === path || !stat.isDirectory())) throw new Error(tr("Un file ignorato da git occupa il posto di {path}: spostalo e riprova", "A file ignored by git is in the place of {path}: move it and try again", { path }));
    }
    if (committed.length) {
      restoring = true;
      await gitOutput(root, ["checkout-index", "-f", "-u", "-z", "--stdin"], committed.map(path => path + "\0").join(""));
      for (const path of committed) {
        const stat = await pathStat(join(root, path));
        if (stat?.isFile()) await chmod(join(root, path), committedMode(modes.get(path), stat.mode & 0o777));
      }
    }
  } catch (error) {
    const reason = errorText(error);
    try { await putBack(); } catch (failure) {
      throw new KeptBackupError(tr("Ripristino non completo ({reason}). I tuoi file sono al sicuro in {held}", "Restore incomplete ({reason}). Your files are safe in {held}", { reason: reason + "; " + String(failure), held }), { cause: error });
    }
    await rm(held, { recursive: true, force: true }).catch(() => {});
    throw error;
  }
  for (const { path } of moved) for (const folder of parentFolders(path)) await dropEmpty(folder);
  await rm(held, { recursive: true, force: true }).catch(() => {});
}

export class KeptBackupError extends Error {}
