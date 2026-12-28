import { cloneRuntimeEnvironment, updateRuntimeEnvironment } from "./runtime-environment.js";

export const ENTERPRISE_TOKENS = ["TALOS_BACKEND_ADMIN_TOKEN", "TALOS_BACKEND_MANAGE_TOKEN", "TALOS_DASHBOARD_SOURCES"] as const;

export function withoutEnterpriseTokens(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const present = ENTERPRISE_TOKENS.some(name => env[name] !== undefined);
  for (const name of ENTERPRISE_TOKENS) delete process.env[name];
  if (!present || env === process.env) return env;
  const next = cloneRuntimeEnvironment(env);
  for (const name of ENTERPRISE_TOKENS) updateRuntimeEnvironment(next, name, undefined);
  return next;
}
