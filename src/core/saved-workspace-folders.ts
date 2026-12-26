import { existsSync, mkdirSync, realpathSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { readConfigObject, updateConfigObject } from "./config-storage.js";
import { homeDirFromEnv, talosConfigDir } from "./env-paths.js";
import { MAX_WORKSPACE_ROOTS } from "./workspace-roots.js";
import { recordOrEmpty, isRecord } from "./values.js";

type Projects = Readonly<Record<string, readonly string[]>>;

const storeFile = (env: NodeJS.ProcessEnv): string => join(resolve(talosConfigDir(env)), "workspace-folders.json");
const disabled = (env: NodeJS.ProcessEnv): boolean => env["TALOS_NO_GLOBAL_CONFIG"] === "1";

function canonical(path: string): string {
  try { return realpathSync.native(path); } catch { return resolve(path); }
}

function projectKey(cwd: string, env: NodeJS.ProcessEnv): string {
  const start = canonical(cwd), home = canonical(homeDirFromEnv(env));
  for (let folder = start; folder !== home; folder = dirname(folder)) {
    if (existsSync(join(folder, ".git"))) return folder;
    if (dirname(folder) === folder) break;
  }
  return start;
}

export const workspaceProjectKey = projectKey;

function projects(stored: Readonly<Record<string, unknown>>): Projects {
  return Object.fromEntries(Object.entries(recordOrEmpty(stored["projects"])).map(([project, folders]) =>
    [project, Array.isArray(folders) ? folders.filter((folder): folder is string => typeof folder === "string") : []]));
}

function usable(folder: string): boolean {
  try { return realpathSync.native(folder) === folder && statSync(folder).isDirectory(); } catch { return false; }
}

export function savedWorkspaceFolders(cwd: string, env: NodeJS.ProcessEnv): readonly string[] {
  if (disabled(env)) return [];
  try {
    const stored = readConfigObject(storeFile(env));
    return isRecord(stored["projects"]) ? projects(stored)[projectKey(cwd, env)] ?? [] : [];
  } catch { return []; }
}

export function withSavedFolders(cwd: string, env: NodeJS.ProcessEnv, active: readonly string[]): readonly string[] {
  const added = savedWorkspaceFolders(cwd, env).filter(folder => folder !== cwd && !active.includes(folder) && usable(folder));
  return [...active, ...added.slice(0, Math.max(0, MAX_WORKSPACE_ROOTS - active.length))];
}

function change(cwd: string, env: NodeJS.ProcessEnv, update: (folders: readonly string[]) => readonly string[]): void {
  if (disabled(env)) throw new Error("Impostazioni personali disattivate: cartella non ricordata");
  const file = storeFile(env), key = projectKey(cwd, env);
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  updateConfigObject(file, current => {
    const { [key]: folders = [], ...others } = projects(current), next = update(folders);
    return { version: 1, projects: { ...others, ...(next.length ? { [key]: next } : {}) } };
  });
}

export function rememberWorkspaceFolder(cwd: string, folder: string, env: NodeJS.ProcessEnv): void {
  const path = realpathSync.native(resolve(cwd, folder));
  change(cwd, env, folders => folders.includes(path) ? folders : [...folders, path]);
}

export function forgetWorkspaceFolder(cwd: string, folder: string, env: NodeJS.ProcessEnv): boolean {
  const names = [resolve(cwd, folder), canonical(resolve(cwd, folder))];
  if (!savedWorkspaceFolders(cwd, env).some(saved => names.includes(saved))) return false;
  change(cwd, env, folders => folders.filter(saved => !names.includes(saved)));
  return true;
}
