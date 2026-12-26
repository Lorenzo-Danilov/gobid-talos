import { randomUUID } from "node:crypto";
import { chmod, readFile, stat } from "node:fs/promises";
import { readBanned } from "../core/permission-rules.js";
import { invokeToolCall } from "../core/tool-executor.js";
import type { Tool, ToolContext, ToolDef } from "../core/types.js";
import { agentView, safeToolPath, secretKindFor } from "./builtin.js";
import { closestText } from "./edit-match.js";
import { postponeFormatting } from "./format-file.js";
import { editorFile } from "./editor-files.js";
import { isNotebook } from "./notebook.js";
import { parsePatch, PatchError, type PatchOperation } from "./patch-format.js";
import { PatchMissing, planChunks } from "./patch-plan.js";
import { toolFailure } from "./tool-result.js";

interface FileCall { readonly path: string; readonly name: "write_file" | "edit_file"; readonly input: Readonly<Record<string, unknown>>; readonly after?: () => Promise<void> }
type FileText = string | null;

const MAX_FILE_BYTES = 32 * 1024 * 1024;
const PATCH_MODELS = /(?:^|[/.:~-])(?:gpt-(?!3|4|oss)|codex(?:-|$))/i;

export function usesPatchTool(model: string, env: NodeJS.ProcessEnv = process.env): boolean {
  const choice = env["TALOS_APPLY_PATCH"];
  return choice === "1" || choice !== "0" && PATCH_MODELS.test(model);
}

export function withPatchTool(offered: readonly ToolDef[], registered: Tool | undefined, model: string, env?: NodeJS.ProcessEnv): readonly ToolDef[] {
  if (!registered || offered.some(tool => tool.name === registered.name) || !usesPatchTool(model, env)) return offered;
  const { name, description, schema } = registered;
  return [...offered, { name, description, schema: schema!, inputSchema: schema! }];
}

async function diskText(ctx: ToolContext, abs: string): Promise<FileText> {
  const info = await stat(abs).catch((error: NodeJS.ErrnoException) => { if (error.code === "ENOENT") return null; throw error; });
  if (!info) return null;
  if (!info.isFile()) throw new PatchError("non e' un file");
  if (info.size > MAX_FILE_BYTES) throw new PatchError("file troppo grande per una patch");
  return (await editorFile(ctx, abs, "edit"))?.text ?? readFile(abs, "utf8");
}

async function planFile(ctx: ToolContext, operation: PatchOperation, known: Map<string, FileText>): Promise<readonly FileCall[]> {
  const { path } = operation, abs = await safeToolPath(ctx, path, "write");
  const textOf = async (target: string): Promise<FileText> => known.has(target) ? known.get(target)! : diskText(ctx, target);
  if (operation.kind === "add") {
    if (await textOf(abs) !== null) throw new PatchError("esiste gia': per cambiarlo usa *** Update File");
    known.set(abs, operation.content);
    return [{ path, name: "write_file", input: { path, content: operation.content } }];
  }
  if (operation.kind === "delete") {
    if (await textOf(abs) === null) throw new PatchError("il file non esiste");
    known.set(abs, null);
    return [{ path, name: "write_file", input: { path, delete: true } }];
  }
  if (secretKindFor(ctx, abs) || readBanned(ctx.permissionDecision, abs)) throw new PatchError("file protetto: una patch dovrebbe leggerne il contenuto. Usa edit_file o write_file");
  if (isNotebook(path) && operation.chunks.length) throw new PatchError("per cambiare un notebook usa edit_file con cell");
  const current = await textOf(abs);
  if (current === null) throw new PatchError("il file non esiste: per crearlo usa *** Add File");
  if (current.includes("\u0000")) throw new PatchError("contiene byte NUL (binario o corrotto): una patch lavora solo su testo");
  const planned = planOrExplain(ctx, abs, current, operation.chunks), target = operation.moveTo ? await safeToolPath(ctx, operation.moveTo, "write") : abs;
  if (target !== abs) {
    const to = operation.moveTo!;
    if (await textOf(target) !== null) throw new PatchError(`${to} esiste gia': scegli un altro nome`);
    const mode = await stat(abs).then(info => info.mode & 0o777, () => undefined);
    known.set(abs, null).set(target, planned.result);
    return [{ path: to, name: "write_file", input: { path: to, content: planned.result }, after: async () => { if (mode !== undefined && process.platform !== "win32") await chmod(target, mode); } },
      { path, name: "write_file", input: { path, delete: true } }];
  }
  known.set(abs, planned.result);
  if (!planned.edits.length) return [];
  if (!current) return [{ path, name: "write_file", input: { path, content: planned.result } }];
  const [only, ...others] = planned.edits;
  return [{ path, name: "edit_file", input: { path, ...(others.length ? { edits: planned.edits } : only) } }];
}

function planOrExplain(ctx: ToolContext, abs: string, current: string, chunks: Parameters<typeof planChunks>[1]) {
  try { return planChunks(current, chunks); }
  catch (error) {
    const near = error instanceof PatchMissing ? closestText(current, error.wanted) : undefined;
    throw near ? new PatchError(`${(error as Error).message}. ${agentView(ctx, abs, near)}`) : error;
  }
}

const listed = (calls: readonly FileCall[]): string => [...new Set(calls.map(call => call.path))].join(", ") || "nessuno";

export const applyPatchTool: Tool = {
  name: "apply_patch",
  title: "Applica una patch",
  description:
    "Crea, modifica, sposta ed elimina file di testo con una patch. E' il modo da preferire per cambiare i file: chiamalo direttamente, non con execute, "
    + "al posto di edit_file e write_file. Piu' file stanno nella stessa patch. Se una parte non corrisponde, nessun file viene modificato.\n"
    + "Formato:\n*** Begin Patch\n*** Update File: src/a.ts\n@@ function somma(a, b) {\n   const x = a;\n-  return x;\n+  return x + b;\n }\n"
    + "*** Add File: src/nuovo.ts\n+export const nuovo = 1;\n*** Delete File: src/vecchio.ts\n*** End Patch\n"
    + "In Update ogni riga inizia con uno spazio (contesto), - (tolta) o + (aggiunta). Metti circa 3 righe di contesto prima e dopo; se non bastano a indicare un solo punto, "
    + "aggiungi una riga @@ con la classe o la funzione. Per spostare un file scrivi *** Move to: percorso subito dopo Update File. *** End of File indica la fine del file.",
  execution: "serial",
  _meta: { ui: { visibility: ["app"] } },
  schema: {
    type: "object",
    properties: { input: { type: "string", description: "Tutta la patch, da *** Begin Patch a *** End Patch" } },
    required: ["input"],
  },
  handler: async (input, ctx) => {
    let operations: readonly PatchOperation[];
    try { operations = parsePatch(String(input["input"] ?? "")); }
    catch (error) { return toolFailure(`errore: patch non valida, nessun file modificato: ${(error as Error).message}`); }
    const known = new Map<string, FileText>(), calls: FileCall[] = [], refused: string[] = [];
    for (const operation of operations) {
      ctx.signal.throwIfAborted();
      try { calls.push(...await planFile(ctx, operation, known)); }
      catch (error) { ctx.signal.throwIfAborted(); refused.push(`${operation.path}: ${(error as Error).message}`); }
    }
    if (refused.length) return toolFailure(`errore: patch non applicata, nessun file modificato.\n${refused.join("\n")}`);
    const outputs: string[] = [];
    for (const [index, call] of calls.entries()) {
      ctx.signal.throwIfAborted();
      const result = await postponeFormatting(calls.slice(index + 1).some(later => later.path === call.path), () =>
        invokeToolCall({ type: "tool_call", id: "patch-" + randomUUID(), name: call.name, input: { ...call.input } }, ctx));
      if (result.isError) return toolFailure(`errore: patch interrotta su ${call.path}: ${result.output}\nGia' applicati: ${listed(calls.slice(0, index))}. Non applicati: ${listed(calls.slice(index))}.`);
      await call.after?.();
      outputs.push(result.output);
    }
    return outputs.join("\n") || "la patch non cambia nulla: i file sono gia' cosi'";
  },
};
