import type { AgentDeps } from "./agent.js";
import type { Provider } from "./types.js";
import { userSettings } from "./user-settings.js";

export interface TitleWriter { readonly provider: Provider; readonly model: string; readonly effort?: string }

export function titleModelName(env: NodeJS.ProcessEnv): string | undefined {
  const saved = userSettings(env)["titleModel"], name = (env["TALOS_TITLE_MODEL"] ?? (typeof saved === "string" ? saved : "")).trim();
  return name && !/^(?:off|none|no)$/i.test(name) ? name : undefined;
}

export function titleWriter(deps: Pick<AgentDeps, "provider" | "config" | "env" | "resolveSkillModel">): TitleWriter {
  const name = titleModelName(deps.env ?? {}), chosen = name ? deps.resolveSkillModel?.(name) : undefined;
  return chosen ? { provider: chosen.provider, model: chosen.modelId } : { provider: deps.provider, model: deps.config.model, effort: deps.config.effort };
}
