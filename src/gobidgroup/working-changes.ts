import { sha256Hex } from "../core/sha256.js";
import { createHash } from "node:crypto";
import { createReadStream, existsSync } from "node:fs";
import { lstat, readlink } from "node:fs/promises";
import { join, resolve } from "node:path";
import { interfaceText as tr } from "../core/translator.js";
import { gitLine, gitOutput } from "./git-bytes.js";

export interface ChangedPath { readonly path: string; readonly signature: string; readonly committed: boolean; readonly indexed: boolean }

export interface WorkingChanges {
  readonly head: string;
  readonly records: string;
  readonly stages: string;
  readonly paths: readonly ChangedPath[];
  readonly nested: readonly string[];
}

export const ABSENT = "absent";
const UNFINISHED = ["MERGE_HEAD", "CHERRY_PICK_HEAD", "REVERT_HEAD", "SQUASH_MSG", "BISECT_LOG", "rebase-merge", "rebase-apply", "sequencer"] as const;

const missing = (error: unknown): boolean => ["ENOENT", "ENOTDIR"].includes((error as NodeJS.ErrnoException).code ?? "");

export async function pathStat(path: string) {
  try { return await lstat(path); } catch (error) { if (missing(error)) return undefined; throw error; }
}

export async function pathSignature(path: string): Promise<string> {
  const stat = await pathStat(path);
  if (!stat || stat.isDirectory()) return ABSENT;
  if (stat.isSymbolicLink()) return "link:" + await readlink(path);
  if (!stat.isFile()) throw new Error(tr("File non copiabile: {path}", "This file cannot be copied: {path}", { path }));
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer);
  return `file:${(stat.mode & 0o777).toString(8)}:${hash.digest("hex")}`;
}

function textNames(output: Buffer): string {
  try { return new TextDecoder("utf-8", { fatal: true }).decode(output); }
  catch { throw new Error(tr("Alcuni file hanno nomi che Talos non sa leggere: rinominali e riprova", "Some files have names Talos cannot read: rename them and try again")); }
}

export async function gitDirectory(root: string): Promise<string> {
  return resolve(root, await gitLine(root, ["rev-parse", "--git-dir"]));
}

async function assertMovable(root: string): Promise<void> {
  const directory = await gitDirectory(root);
  if (UNFINISHED.some(name => existsSync(join(directory, name))))
    throw new Error(tr("C'è un'operazione git a metà (unione o rebase): concludila o annullala, poi riprova", "A git operation is unfinished (merge or rebase): finish or cancel it, then try again"));
}

function parseRecord(record: string): { readonly path: string; readonly indexed: boolean } {
  if (record.startsWith("? ")) return { path: record.slice(2), indexed: false };
  const fields = record.split(" ");
  if (fields[0] !== "1") throw new Error(tr("Ci sono file in conflitto: risolvili, poi riprova", "Some files are in conflict: resolve them, then try again"));
  if (fields[2]!.startsWith("S")) throw new Error(tr("Ci sono modifiche in un sottomodulo git: salvale lì con un commit, poi riprova", "A git submodule has changes: commit them there, then try again"));
  return { path: fields.slice(8).join(" "), indexed: true };
}

export async function readWorkingChanges(root: string, signal?: AbortSignal): Promise<WorkingChanges> {
  await assertMovable(root);
  const head = await gitLine(root, ["rev-parse", "--verify", "HEAD^{commit}"], signal);
  const status = textNames(await gitOutput(root, ["status", "--porcelain=v2", "-z", "--no-renames", "--untracked-files=all", "--ignore-submodules=none"], undefined, signal));
  const all = status.split("\0").filter(Boolean);
  const nested = all.filter(record => record.startsWith("? ") && record.endsWith("/"));
  const records = all.filter(record => !nested.includes(record));
  const stages = sha256Hex(await gitOutput(root, ["ls-files", "--stage", "-v", "-z"], undefined, signal));
  const committed = new Set(textNames(await gitOutput(root, ["ls-tree", "-r", "-z", "--name-only", "--full-tree", head], undefined, signal)).split("\0"));
  const paths: ChangedPath[] = [];
  for (const { path, indexed } of records.map(parseRecord)) {
    signal?.throwIfAborted();
    paths.push({ path, indexed, committed: committed.has(path), signature: await pathSignature(join(root, path)) });
  }
  return { head, records: records.join("\0"), stages, paths, nested: nested.map(record => record.slice(2)) };
}

export function sameWorkingChanges(a: WorkingChanges, b: WorkingChanges): boolean {
  return a.head === b.head && a.records === b.records && a.stages === b.stages
    && a.paths.length === b.paths.length && a.paths.every((item, index) => item.path === b.paths[index]!.path && item.signature === b.paths[index]!.signature);
}
