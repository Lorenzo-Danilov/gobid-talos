import { realpathSync, statSync } from "node:fs";
import { isAbsolute, relative, resolve, sep } from "node:path";
import type { ToolContext } from "./types.js";

export function agentDirectory(value: unknown, ctx: Pick<ToolContext, "cwd" | "fsRoots" | "executionTarget">): string {
  if (value === undefined) return ctx.cwd;
  if (typeof value !== "string" || !value.trim() || value.includes("\0")) throw new Error("Directory agente non valida");
  const platform=process.platform==='win32'?'windows':process.platform==='darwin'?'macos':'linux';
  if(ctx.executionTarget&&ctx.executionTarget.platform!==platform)throw new Error("La directory agente deve essere verificata dal runtime sulla piattaforma del target");
  const directory = realpathSync.native(resolve(ctx.cwd, value));
  if (!statSync(directory).isDirectory()) throw new Error("La directory agente deve essere una cartella");
  const allowed = [ctx.cwd, ...(ctx.fsRoots ?? [])].some(root => {
    const path = relative(realpathSync.native(root), directory);
    return !isAbsolute(path) && path !== ".." && !path.startsWith(".." + sep);
  });
  if (!allowed) throw new Error("Directory agente fuori dalle root workspace autorizzate");
  return directory;
}
