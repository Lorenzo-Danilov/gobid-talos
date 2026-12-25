import { realpathSync, statSync } from "node:fs";
import { resolve } from "node:path";

export const MAX_WORKSPACE_ROOTS = 32;

export class WorkspaceRootError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "WorkspaceRootError";
  }
}

function envRoots(raw: string | undefined): readonly string[] {
  const value = String(raw ?? "").trim();
  if (!value) return [];
  try {
    const parsed: unknown = JSON.parse(value);
    if (!Array.isArray(parsed) || parsed.some((item) => typeof item !== "string")) {
      throw new WorkspaceRootError("TALOS_WORKSPACE_ROOTS deve essere un array JSON di percorsi");
    }
    return parsed;
  } catch (err) {
    if (err instanceof WorkspaceRootError) throw err;
    throw new WorkspaceRootError("TALOS_WORKSPACE_ROOTS contiene JSON non valido");
  }
}

function legacyRoots(raw: string | undefined): readonly string[] {
  return String(raw ?? "")
    .split(/[;,]/)
    .map((item) => item.trim())
    .filter(Boolean);
}

function canonicalDirectory(raw: string, cwd: string): string {
  const target = resolve(cwd, raw);
  try {
    const canonical = realpathSync.native(target);
    if (!statSync(canonical).isDirectory()) {
      throw new WorkspaceRootError(`la root workspace non e' una cartella: ${raw}`);
    }
    return canonical;
  } catch (err) {
    if (err instanceof WorkspaceRootError) throw err;
    throw new WorkspaceRootError(`root workspace non disponibile: ${raw}`);
  }
}

function pathKey(value: string): string {
  return process.platform === "win32" ? value.toLowerCase() : value;
}

export function resolveWorkspaceRoots(opts: {
  readonly cwd: string;
  readonly explicit?: readonly string[];
  readonly env?: NodeJS.ProcessEnv;
}): readonly string[] {
  const cwd = canonicalDirectory(opts.cwd, process.cwd());
  const env = opts.env ?? process.env;
  const candidates = [
    ...envRoots(env["TALOS_WORKSPACE_ROOTS"]),
    ...legacyRoots(env["TALOS_EXTRA_ROOTS"]),
    ...(opts.explicit ?? []),
  ];
  if (candidates.length > MAX_WORKSPACE_ROOTS) {
    throw new WorkspaceRootError(`troppe root workspace: massimo ${MAX_WORKSPACE_ROOTS}`);
  }
  const seen = new Set<string>([pathKey(cwd)]);
  const roots: string[] = [];
  for (const raw of candidates) {
    const value = String(raw ?? "").trim();
    if (!value) continue;
    const canonical = canonicalDirectory(value, cwd);
    const key = pathKey(canonical);
    if (seen.has(key)) continue;
    seen.add(key);
    roots.push(canonical);
  }
  return Object.freeze(roots);
}

export function workspaceSystemBlock(cwd: string, roots: readonly string[]): string {
  if (!roots.length) return "";
  return [
    "# Workspace multi-root",
    `La cartella primaria e': ${cwd}`,
    "Le seguenti cartelle fanno parte dello stesso progetto e sono accessibili nello stesso turno:",
    ...roots.map((root) => `- ${root}`),
    "Trattale come un unico workspace; non cercare copie del progetto fuori da queste root.",
  ].join("\n");
}
