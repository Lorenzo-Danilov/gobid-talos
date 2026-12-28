import { skillProblems, type SkillProblem } from "../skills/skill-problems.js";
import { customProviderProblems } from "./custom-providers.js";
import { registryPolicyProblem } from "./registry-policy.js";
import { normalizePermissionRules } from "./permission-rules.js";

export function hiddenProblems(env: NodeJS.ProcessEnv): { readonly skillProblems: readonly SkillProblem[]; readonly policyProblem?: string; readonly providerProblems: ReturnType<typeof customProviderProblems> } {
  const policyProblem = registryPolicyProblem(env, normalizePermissionRules);
  return { skillProblems: skillProblems(), providerProblems: customProviderProblems(env), ...(policyProblem ? { policyProblem } : {}) };
}
