import {vaultReferences} from "../core/project-vault.js";
import {isRecord} from "../core/values.js";
import {secretFileKind} from "../core/secrets.js";
import {completeCellEdit, isNotebook} from "./notebook.js";
import {expectedFields, normalizeToolInput} from "./normalize-input.js";

export function fileMutationInput(name: string, raw: Record<string, unknown>, schema?: Readonly<Record<string, unknown>>): Record<string, unknown> & {path: string} {
  const input = normalizeToolInput(raw, schema);
  if (typeof input.path !== "string" || !input.path.trim()) throw new Error("Input non valido: campo 'path' mancante o vuoto. " + expectedFields(input, schema));
  if (name === "write_file" && input.vault_env === undefined && input.delete !== true && typeof input.content !== "string") throw new Error("Input non valido: campo 'content' mancante o non testuale");
  if (name === "write_file" && input.vault_env !== undefined) {
    vaultReferences(input.vault_env);
    if (input.content !== undefined || input.append === true || secretFileKind(input.path.trim()) !== "env") throw new Error("vault_env richiede un file .env, senza content e senza append.");
  }
  if (name === "edit_file") {
    const edits = Array.isArray(input.edits) && input.edits.length ? input.edits : [input];
    const wholeCell = (edit: unknown): boolean => isNotebook(String(input.path).trim()) && isRecord(edit) && completeCellEdit(edit);
    if (edits.some(edit => !wholeCell(edit) && (!edit || typeof edit !== "object" || typeof edit.old_string !== "string" || typeof edit.new_string !== "string"))) {
      throw new Error("Input non valido: old_string e new_string sono obbligatorie in ogni modifica. " + expectedFields(input, schema));
    }
  }
  return {...input, path: input.path.trim()};
}
