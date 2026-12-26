import { modelCapabilities } from "./models-dev.js";
import { DECLARED_EFFORT_PROVIDERS, modelEfforts } from "./model-effort.js";
import { modelSetting } from "./model-settings.js";
export type EffortLevel = "" | "none" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max";

function normalizeEffort(effort: string | undefined): EffortLevel {
  const e = (effort ?? "").trim().toLowerCase();
  return e === "none" || e === "minimal" || e === "low" || e === "medium" || e === "high" || e === "xhigh" || e === "max" ? e : "";
}

function nativeEffort(model: string, effort: string | undefined, env: NodeJS.ProcessEnv): string | null | undefined {
  const metadata = modelCapabilities(model, env);
  if (!metadata) return undefined;
  const e = normalizeEffort(effort);
  return modelEfforts(model, metadata).includes(e) ? e || null : null;
}

export function openaiReasoningEffort(effort: string | undefined, env: NodeJS.ProcessEnv): string | null {
  const e = normalizeEffort(effort);
  if (!e) return null;
  if (e === "max") return /^xhigh$/i.test(env["TALOS_OPENAI_MAX_EFFORT"] ?? "") ? "xhigh" : "high";
  return e;
}

export function responsesReasoningEffort(model: string, effort: string | undefined, env: NodeJS.ProcessEnv): string | null {
  const native = nativeEffort(`openai/${model}`, effort, env);
  if (native !== undefined) return native;
  if (/(?:^|\/)gpt-6-astra(?:$|-)/i.test(model)) return normalizeEffort(effort) || null;
  return openaiReasoningEffort(effort, env);
}

export function geminiReasoningEffort(effort: string | undefined): string | null {
  const e = normalizeEffort(effort);
  if (!e) return null;
  return e === "max" || e === "xhigh" ? "high" : e;
}

export function openrouterReasoning(effort: string | undefined): { effort: string } | null {
  const e = normalizeEffort(effort);
  if (!e) return null;
  return { effort: e === "max" ? "high" : e };
}

export function anthropicEffort(effort: string | undefined, model?: string): Record<string, unknown> | null {
  const native = model ? nativeEffort(`anthropic/${model}`, effort, process.env) : undefined;
  const e = native === undefined ? normalizeEffort(effort) : native;
  if (!e) return null;
  if (model && !modelEfforts(`anthropic/${model}`).includes(e as EffortLevel)) return null;
  // Without `display` recent Claude models return their thinking empty (only the signature): ask for the
  // summary, so the reasoning reaches the user (`agent_thought_chunk` over ACP).
  return { output_config: { effort: native !== undefined || (model && /claude-(?:fable|opus|sonnet)-5|claude-haiku-5-5/.test(model)) ? e : e === "xhigh" ? "high" : e }, thinking: { type: "adaptive", display: "summarized" } };
}

export function providerReasoningField(provider: string, baseUrl: string, effort: string | undefined, env: NodeJS.ProcessEnv, model: string): { key: string; value: unknown } | null {
  const own = modelSetting(`${provider}/${model}`, env)?.efforts, level = normalizeEffort(effort);
  if (own) return !level || !own.includes(level) ? null : /openrouter\.ai/i.test(baseUrl) ? { key: "reasoning", value: { effort: level } } : { key: "reasoning_effort", value: level };
  if (DECLARED_EFFORT_PROVIDERS.includes(provider)) return level && modelEfforts(`${provider}/${model}`, modelCapabilities(`${provider}/${model}`, env)).includes(level) ? { key: "reasoning_effort", value: level } : null;
  return compatReasoningField(baseUrl, effort, env, model);
}

export function compatReasoningField(
  baseUrl: string,
  effort: string | undefined,
  env: NodeJS.ProcessEnv,
  model?: string,
): { key: string; value: unknown } | null {
  if (!normalizeEffort(effort)) return null;
  const provider = /openrouter\.ai/i.test(baseUrl) ? "openrouter" : /generativelanguage\.googleapis\.com/i.test(baseUrl) ? "google"
    : /api\.openai\.com/i.test(baseUrl) ? "openai" : /api\.together\.xyz/i.test(baseUrl) ? "togetherai" : undefined;
  const native = provider && model ? nativeEffort(`${provider}/${model}`, effort, env) : undefined;
  if (native !== undefined) return native ? { key: provider === "openrouter" ? "reasoning" : "reasoning_effort", value: provider === "openrouter" ? { effort: native } : native } : null;
  if (provider && model) {
    const levels = modelEfforts(`${provider}/${model}`);
    if (levels.length > 1 && levels.includes(normalizeEffort(effort))) return { key: provider === "openrouter" ? "reasoning" : "reasoning_effort", value: provider === "openrouter" ? { effort: normalizeEffort(effort) } : normalizeEffort(effort) };
    if (provider === "openai" && /^gpt-4/.test(model)) return null;
  }
  if (/openrouter\.ai/i.test(baseUrl)) {
    const r = openrouterReasoning(effort);
    return r ? { key: "reasoning", value: r } : null;
  }
  if (/generativelanguage\.googleapis\.com/i.test(baseUrl)) {
    const v = geminiReasoningEffort(effort);
    return v ? { key: "reasoning_effort", value: v } : null;
  }
  if (/api\.openai\.com/i.test(baseUrl)) {
    const v = openaiReasoningEffort(effort, env);
    return v ? { key: "reasoning_effort", value: v } : null;
  }
  if (/api\.together\.xyz/i.test(baseUrl)) {
    const e = normalizeEffort(effort);
    return { key: "reasoning_effort", value: e };
  }
  return null;
}
