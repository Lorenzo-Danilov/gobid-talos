import { cp, lstat, rename, rm } from "node:fs/promises";
import { relative } from "node:path";
import type { Tool } from "../core/types.js";
import { safeToolPath } from "./builtin.js";

const validPath = (value: unknown): string => {
  if (typeof value !== "string" || !value.trim() || value.length > 4096 || value.includes("\0")) throw new Error("Percorso file_change non valido");
  return value;
};

export const modFileChange: Tool = {
  name: "file_change",
  description: "Rimuove, rinomina o copia un file o una cartella del progetto, con conferma.",
  execution: "serial",
  schema: { type: "object", properties: { action: { type: "string", enum: ["remove", "rename", "copy"] }, path: { type: "string" }, to: { type: "string" } },
    required: ["action", "path"] },
  handler: async (input, ctx) => {
    const action = input.action;
    if (action !== "remove" && action !== "rename" && action !== "copy") throw new Error("Azione file_change non valida");
    const from = await safeToolPath(ctx, validPath(input.path), "write");
    const to = action === "remove" ? undefined : await safeToolPath(ctx, validPath(input.to), "write");
    if (to === from) throw new Error("Origine e destinazione coincidono");
    const label = (path: string) => relative(ctx.cwd, path) || path;
    let info;
    try { info = await lstat(from); } catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") throw new Error("ENOENT: " + label(from)); throw error; }
    if (to && action !== "remove") { try { await lstat(to); throw new Error("EEXIST: " + label(to)); } catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; } }
    const detail = action === "remove" ? `rimuovi ${label(from)}${info.isDirectory() ? " (cartella)" : ""}` : `${action === "rename" ? "rinomina" : "copia"} ${label(from)} -> ${label(to!)}`;
    if (!await ctx.confirm("file_change", detail, ctx.signal)) throw new Error("Modifica dei file negata");
    ctx.signal.throwIfAborted();
    if (action === "remove") await rm(from, { recursive: info.isDirectory(), force: false });
    else if (action === "rename") await rename(from, to!);
    else await cp(from, to!, { recursive: info.isDirectory(), errorOnExist: true, force: false, verbatimSymlinks: true });
    return JSON.stringify({ action, path: label(from), ...(to ? { to: label(to) } : {}) });
  },
};
