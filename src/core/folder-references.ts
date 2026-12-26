import { mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { readConfigObject, updateConfigObject } from "./config-storage.js";
import { talosConfigDir } from "./env-paths.js";
import { workspaceProjectKey } from "./saved-workspace-folders.js";
import { recordOrEmpty } from "./values.js";

export interface FolderReference { readonly path: string; readonly name: string; readonly description: string }

const NAME = /^[\p{L}\p{N}][\p{L}\p{N} ._-]{0,39}$/u;
export const MAX_REFERENCE_DESCRIPTION = 300;

const storeFile = (env: NodeJS.ProcessEnv): string => join(resolve(talosConfigDir(env)), "folder-references.json");
const singleLine = (text: string): string => text.replace(/[\p{Cc}\p{Cf}\s]+/gu, " ").trim();

export function parseFolderReference(path: string, value: unknown): FolderReference | undefined {
  const raw = recordOrEmpty(value), name = singleLine(String(raw["name"] ?? "")), description = singleLine(String(raw["description"] ?? ""));
  return NAME.test(name) && description.length <= MAX_REFERENCE_DESCRIPTION ? { path, name, description } : undefined;
}

export function folderReferences(cwd: string, env: NodeJS.ProcessEnv, open: readonly string[]): readonly FolderReference[] {
  if (env["TALOS_NO_GLOBAL_CONFIG"] === "1" || !open.length) return [];
  try {
    const saved = recordOrEmpty(recordOrEmpty(readConfigObject(storeFile(env))["projects"])[workspaceProjectKey(cwd, env)]);
    return open.flatMap(path => Object.hasOwn(saved, path) ? parseFolderReference(path, saved[path]) ?? [] : []);
  } catch { return []; }
}

export function saveFolderReference(cwd: string, env: NodeJS.ProcessEnv, path: string, reference: { readonly name: string; readonly description: string } | undefined): void {
  if (env["TALOS_NO_GLOBAL_CONFIG"] === "1") throw new Error("Impostazioni personali disattivate: nome della cartella non ricordato");
  const parsed = reference && parseFolderReference(path, reference), file = storeFile(env), key = workspaceProjectKey(cwd, env);
  if (reference && !parsed) throw new Error("Nome o descrizione della cartella non validi");
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  updateConfigObject(file, current => {
    const { [key]: project, ...others } = recordOrEmpty(current["projects"]), { [path]: _previous, ...folders } = recordOrEmpty(project);
    const next = parsed ? { ...folders, [path]: { name: parsed.name, description: parsed.description } } : folders;
    return { version: 1, projects: { ...others, ...(Object.keys(next).length ? { [key]: next } : {}) } };
  });
}
