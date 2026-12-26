import { skillProblems, type SkillProblem } from "../skills/skill-problems.js";
import { registryPolicyProblem } from "./registry-policy.js";
import { normalizePermissionRules } from "./permission-rules.js";

export function hiddenProblems(env: NodeJS.ProcessEnv): { readonly skillProblems: readonly SkillProblem[]; readonly policyProblem?: string } {
  const policyProblem = registryPolicyProblem(env, normalizePermissionRules);
  return { skillProblems: skillProblems(), ...(policyProblem ? { policyProblem } : {}) };
}
