import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { repositoryParents } from "./repository-folders.js";

export type TrustDecision = "trust" | "deny";
export type DefaultProjectTrust = "ask" | "trust" | "deny";

const TRUST_RESOURCES = [
  ".talos/settings.json",
  ".talos/hooks.json",
  ".talos/permissions.json",
  ".talos/permissions.local.json",
  ".talos/plugins.json",
  ".talos/extensions",
  ".talos/skills",
  ".agents/skills",
  ".talos/prompts",
  ".talos/themes",
  ".talos/SYSTEM.md",
  ".talos/APPEND_SYSTEM.md",
  ".pi/settings.json",
  ".pi/extensions",
  ".pi/skills",
  ".pi/prompts",
  ".pi/themes",
] as const;

const SHARED_SKILLS = [".agents/skills", ".talos/skills"] as const;

export function resourcesRequiringTrust(cwd: string): readonly string[] {
  const inherited = repositoryParents(cwd).flatMap(folder => SHARED_SKILLS.map(path => join(folder, path))).filter(existsSync);
  return [...TRUST_RESOURCES.filter((rel) => existsSync(join(cwd, rel))), ...inherited.map(path => relative(resolve(cwd), path))];
}

function trustFile(env: NodeJS.ProcessEnv): string {
  const override = env["TALOS_CONFIG_DIR"];
  const base = override ? override : join(homedir(), ".talos", "agent");
  return join(base, "trust.json");
}

type TrustStore = Record<string, TrustDecision>;

export function readTrustStore(env: NodeJS.ProcessEnv): TrustStore {
  const file = trustFile(env);
  if (!existsSync(file)) return {};
  try {
    const raw = JSON.parse(readFileSync(file, "utf8")) as unknown;
    if (typeof raw !== "object" || raw === null) return {};
    const out: TrustStore = {};
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
      if (v === "trust" || v === "deny") out[k] = v;
    }
    return out;
  } catch {
    return {};
  }
}

export function writeTrustDecision(env: NodeJS.ProcessEnv, cwd: string, decision: TrustDecision): void {
  const file = trustFile(env);
  const store = readTrustStore(env);
  const next = { ...store, [resolve(cwd)]: decision };
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(next, null, 2), "utf8");
}

function isAncestorOrSelf(ancestor: string, target: string): boolean {
  const rel = relative(ancestor, target);
  return rel === "" || (!rel.startsWith("..") && !rel.includes(":"));
}

export function savedDecision(store: TrustStore, cwd: string): TrustDecision | undefined {
  const target = resolve(cwd);
  let best: { path: string; decision: TrustDecision } | undefined;
  for (const [path, decision] of Object.entries(store)) {
    if (isAncestorOrSelf(path, target)) {
      if (!best || path.length > best.path.length) best = { path, decision };
    }
  }
  return best?.decision;
}

export function parseDefaultTrust(value: string | undefined): DefaultProjectTrust {
  return value === "trust" || value === "deny" ? value : "ask";
}

export function projectAlreadyTrusted(cwd: string, env: NodeJS.ProcessEnv): boolean {
  if (resourcesRequiringTrust(cwd).length === 0) return true;
  const saved = savedDecision(readTrustStore(env), cwd);
  return saved ? saved === "trust" : parseDefaultTrust(env["TALOS_DEFAULT_TRUST"]) === "trust";
}

export interface TrustResolution {
  readonly trusted: boolean;
  readonly resources: readonly string[];
  readonly persist: boolean;
  readonly source: "default" | "stored" | "prompt";
}

export async function resolveProjectTrust(opts: {
  readonly cwd: string;
  readonly env: NodeJS.ProcessEnv;
  readonly defaultTrust: DefaultProjectTrust;
  readonly prompt?: (resources: readonly string[]) => Promise<boolean>;
}): Promise<TrustResolution> {
  const resources = resourcesRequiringTrust(opts.cwd);
  if (resources.length === 0) return { trusted: true, resources, persist: false, source: "default" };

  const saved = savedDecision(readTrustStore(opts.env), opts.cwd);
  if (saved) return { trusted: saved === "trust", resources, persist: false, source: "stored" };

  if (opts.defaultTrust === "trust") return { trusted: true, resources, persist: false, source: "default" };
  if (opts.defaultTrust === "deny") return { trusted: false, resources, persist: false, source: "default" };

  if (opts.prompt) {
    const granted = await opts.prompt(resources);
    return { trusted: granted, resources, persist: true, source: "prompt" };
  }
  return { trusted: false, resources, persist: false, source: "default" };
}
