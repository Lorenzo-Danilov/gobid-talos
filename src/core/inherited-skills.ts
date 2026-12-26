import { existsSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { repositoryParents } from "./repository-folders.js";
import { parseDefaultTrust, readTrustStore, savedDecision, writeTrustDecision } from "./trust.js";

const SKILL_FOLDERS = [".agents/skills", ".talos/skills"] as const;

function inheritedSkillRoots(cwd: string, home?: string): readonly string[] {
  return repositoryParents(cwd, home).flatMap(folder => SKILL_FOLDERS.map(path => join(folder, path))).filter(existsSync);
}

export function trustedInheritedSkillRoots(cwd: string, env: NodeJS.ProcessEnv, home?: string): readonly string[] {
  const roots = inheritedSkillRoots(cwd, home);
  if (!roots.length) return roots;
  const store = readTrustStore(env), usual = parseDefaultTrust(env["TALOS_DEFAULT_TRUST"]);
  return roots.filter(root => (savedDecision(store, root) ?? usual) === "trust");
}

export async function askInheritedSkills(cwd: string, env: NodeJS.ProcessEnv, prompt?: (resources: readonly string[]) => Promise<boolean>): Promise<void> {
  if (!prompt || parseDefaultTrust(env["TALOS_DEFAULT_TRUST"]) !== "ask") return;
  const roots = inheritedSkillRoots(cwd);
  if (!roots.length) return;
  const store = readTrustStore(env), undecided = roots.filter(root => savedDecision(store, root) === undefined);
  if (!undecided.length) return;
  const granted = await prompt(undecided.map(root => relative(resolve(cwd), root)));
  for (const root of undecided) writeTrustDecision(env, root, granted ? "trust" : "deny");
}
