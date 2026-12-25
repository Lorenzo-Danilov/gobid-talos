import { constants } from "node:fs";
import { chmod, copyFile, mkdir, readlink, realpath, rmdir, symlink, unlink } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { isInside } from "../core/path-inside.js";
import { gitBytes, gitLine } from "./git-bytes.js";
import { ABSENT, gitDirectory, pathStat, type WorkingChanges } from "./working-changes.js";

export function parentFolders(path: string): readonly string[] {
  const parents: string[] = [];
  for (let parent = dirname(path); parent !== "."; parent = dirname(parent)) parents.push(parent);
  return parents;
}

export async function removeEmptyFolder(path: string): Promise<boolean> {
  try { await rmdir(path); return true; } catch { return false; }
}

async function copyIndex(from: string, to: string): Promise<void> {
  const target = await gitDirectory(to);
  const shared = await gitLine(from, ["rev-parse", "--shared-index-path"]);
  if (shared) await copyFile(join(await gitDirectory(from), basename(shared)), join(target, basename(shared)));
  await copyFile(join(await gitDirectory(from), "index"), join(target, "index"));
}

async function clearChanged(root: string, changes: WorkingChanges): Promise<void> {
  for (const { path } of changes.paths) {
    const stat = await pathStat(join(root, path));
    if (stat && !stat.isDirectory()) await unlink(join(root, path));
  }
  for (const { path } of changes.paths) for (const folder of [path, ...parentFolders(path)]) await removeEmptyFolder(join(root, folder));
}

export async function copyWorkingChanges(from: string, to: string, changes: WorkingChanges, signal: AbortSignal): Promise<void> {
  await copyIndex(from, to);
  await clearChanged(to, changes);
  const folders = new Set<string>();
  for (const { path, signature } of changes.paths) {
    signal.throwIfAborted();
    if (signature === ABSENT) continue;
    const source = join(from, path), target = join(to, path);
    await mkdir(dirname(target), { recursive: true, mode: 0o700 });
    if (!isInside(to, await realpath(dirname(target)))) throw new Error(path);
    if (signature.startsWith("link:")) await symlink(await readlink(source), target);
    else {
      await copyFile(source, target, constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE);
      await chmod(target, (await pathStat(source))!.mode & 0o777);
    }
    for (const folder of parentFolders(path)) folders.add(folder);
  }
  for (const folder of [...folders].sort((a, b) => b.length - a.length).concat("")) await chmod(join(to, folder), (await pathStat(join(from, folder)))!.mode & 0o777);
  await gitBytes(to, ["update-index", "-q", "--refresh"], undefined, signal);
}
