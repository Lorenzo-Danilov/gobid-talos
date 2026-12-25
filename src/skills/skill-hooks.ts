import { dirname, join } from "node:path";
import { managedPolicy } from "../core/managed-policy.js";
import type { Skill } from "./skills.js";
import { normalizeHookSpec } from "../hooks/spec.js";
import type { HookBindingOptions } from "../hooks/bind.js";
import type { ScopedHook } from "../hooks/scoped.js";

export function skillHookBindings(skill: Skill, options: { cwd: string; sessionDir: string; sessionId: string; env: NodeJS.ProcessEnv;
  signal: AbortSignal; evaluate?: HookBindingOptions["evaluate"] }): ScopedHook[] {
  if (managedPolicy(options.env).managedHooksOnly) return [];
  const bindings: ScopedHook[] = [];
  for (const [event, groups] of Object.entries(skill.hooks ?? {})) {
    if (!Array.isArray(groups)) throw new Error("Gruppi hook della skill non validi");
    for (const raw of groups) {
      const group = raw as Record<string, unknown>;
      if (!Array.isArray(group["hooks"])) throw new Error("Handler hook della skill mancanti");
      for (const value of group["hooks"]) bindings.push({ hook: normalizeHookSpec({ ...value as Record<string, unknown>, matcher: group["matcher"] ?? "" }, event),
        options: { ...options, allowOnce: true, root: skill.pluginContext?.root ?? dirname(skill.path), data: skill.pluginContext?.data ?? join(options.sessionDir, ".skill-data"),
          options: skill.pluginContext?.options ?? {}, context: () => ({ session_id: options.sessionId }) } });
    }
  }
  return bindings;
}
