import { existsSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { defaultMemoryDir, homeDirFromEnv, talosConfigDir } from "../core/env-paths.js";
import { knownProjectFolders } from "../core/project-folders.js";
import { readTrustStore, savedDecision } from "../core/trust.js";
import { EnterpriseError } from "./errors.js";
import { optionalText, requiredText, type OperationInput } from "./operation.js";

export interface Project { readonly id: string; readonly folder?: string; readonly sessions: string; readonly memory: string }
export interface Place { readonly scope: "user" | "project"; readonly folder: string; readonly trusted: boolean }

export function projects(env: NodeJS.ProcessEnv): readonly Project[] {
  const root = join(talosConfigDir(env), "projects"), folders = knownProjectFolders(env);
  if (!existsSync(root)) return [];
  return readdirSync(root, { withFileTypes: true }).filter(entry => entry.isDirectory()).map(({ name }) => {
    const folder = folders.get(name), state = join(root, name);
    return { id: name, ...(folder ? { folder } : {}), sessions: join(state, "sessions"), memory: folder && defaultMemoryDir(folder, env) || join(state, "memory") };
  });
}

export function projectOf(input: OperationInput, env: NodeJS.ProcessEnv): Project {
  const id = requiredText(input, "project"), found = projects(env).find(project => project.id === id);
  if (!found) throw new EnterpriseError(`progetto sconosciuto: ${id}`, "not_found");
  return found;
}

export function placeOf(input: OperationInput, env: NodeJS.ProcessEnv): Place {
  if (optionalText(input, "project") === undefined) return { scope: "user", folder: homeDirFromEnv(env) || homedir(), trusted: true };
  const project = projectOf(input, env);
  if (!project.folder || !existsSync(project.folder)) throw new EnterpriseError(`la cartella del progetto ${project.id} non e' nota`, "not_found");
  return { scope: "project", folder: project.folder, trusted: savedDecision(readTrustStore(env), project.folder) === "trust" };
}
