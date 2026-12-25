import { readFile, realpath, stat, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { EditorUnsupportedError, editorFeatureEnabled } from "../core/editor-host.js";
import { isInside } from "../core/path-inside.js";
import { sessionTempDir } from "../core/session-temp.js";
import type { ToolContext } from "../core/types.js";

export type EditorFileUse = "read" | "edit" | "overwrite";

export interface EditorFile {
  readonly text?: string;
  readonly unsaved: boolean;
  changed(): Promise<boolean>;
  write(content: string): Promise<string>;
}

export const EDITOR_FILE_MAX_BYTES = 2_000_000;
export const UNSAVED_NOTE = "\n[testo preso dall'editor: ha modifiche non ancora salvate, quindi bash e le ricerche vedono la versione vecchia sul disco]";
const NOT_ON_DISK_NOTE = "\n[la versione sul disco e' diversa da quella appena scritta: l'editor non l'ha ancora salvata oppure l'ha riformattata. Rileggi il file prima di altre modifiche]";

type EditorContext = Pick<ToolContext, "editor" | "env" | "cwd" | "sessionDir" | "sessionId" | "fsRoots" | "currentFsRoots" | "executionTarget" | "signal">;

const lines = (text: string): string => text.replace(/\r\n/g, "\n");

async function diskText(path: string): Promise<string | undefined> {
  try { return await readFile(path, "utf8"); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined; throw error; }
}

async function realTarget(path: string): Promise<string | undefined> {
  try { return await realpath(path); } catch { }
  const parent = dirname(path);
  if (parent === path) return undefined;
  const folder = await realTarget(parent);
  return folder && join(folder, basename(path));
}

async function insideWorkspace(ctx: EditorContext, path: string): Promise<boolean> {
  const target = await realTarget(path);
  if (!target) return false;
  const roots = [ctx.cwd, ...(ctx.currentFsRoots ? ctx.currentFsRoots() : ctx.fsRoots) ?? []];
  const real = await Promise.all(roots.map(root => realpath(root).catch(() => undefined)));
  const temporary = ctx.sessionDir && ctx.sessionId ? sessionTempDir(ctx.env ?? process.env, ctx.sessionDir, ctx.sessionId) : null;
  if (temporary && isInside(await realpath(temporary).catch(() => temporary), target)) return false;
  return real.some(root => root !== undefined && isInside(root, target));
}

function withDiskLineEndings(text: string, disk: string): string {
  return disk.includes("\r\n") && !text.includes("\r\n") && lines(disk).length !== disk.length ? text.replace(/\n/g, "\r\n") : text;
}

export async function editorFile(ctx: EditorContext, path: string, use: EditorFileUse): Promise<EditorFile | undefined> {
  const { editor } = ctx;
  if (!editor || !editorFeatureEnabled(ctx.env, "TALOS_ACP_EDITOR_FILES")) return undefined;
  if (ctx.executionTarget && ctx.executionTarget.kind !== "local") return undefined;
  const access = editor.fileAccess();
  if (use === "read" ? !access.read : !access.write || use === "edit" && !access.read) return undefined;
  if (((await stat(path).catch(() => undefined))?.size ?? 0) > EDITOR_FILE_MAX_BYTES) return undefined;
  const disk = await diskText(path);
  if (disk === undefined && use === "read") return undefined;
  if (disk !== undefined && disk.includes("\0")) return undefined;
  if (!await insideWorkspace(ctx, path)) return undefined;
  const read = async (): Promise<string> => withDiskLineEndings(await editor.readTextFile(path, ctx.signal), disk ?? "");
  let text: string | undefined;
  if (disk !== undefined && access.read) {
    try { text = await read(); }
    catch { ctx.signal.throwIfAborted(); return undefined; }
    if (text.length > EDITOR_FILE_MAX_BYTES || text.includes("\0")) return undefined;
  }
  const unsaved = text !== undefined && lines(text) !== lines(disk ?? "");
  return {
    ...(text !== undefined ? { text } : {}),
    unsaved,
    changed: async () => text !== undefined && await read() !== text,
    write: async content => {
      ctx.signal.throwIfAborted();
      try { await editor.writeTextFile(path, content, ctx.signal); }
      catch (error) {
        if (error instanceof EditorUnsupportedError && !unsaved) { await writeFile(path, content, "utf8"); return ""; }
        throw new Error(`l'editor non ha confermato la scrittura (${(error as Error).message}). Non ho scritto sul disco per non coprire modifiche aperte nell'editor: rileggi il file prima di riprovare`);
      }
      const saved = await diskText(path).catch(() => undefined);
      return saved !== undefined && lines(saved) === lines(content) ? "" : NOT_ON_DISK_NOTE;
    },
  };
}
