import { modelCapabilities } from "../providers/models-dev.js";
import { limitSetting } from "../providers/model-settings.js";

export function maxInputFor(model: string): number {
  return modelCapabilities(model)?.inputLimit || Number.POSITIVE_INFINITY;
}

export function maxOutputFor(model: string): number {
  const catalogLimit = limitSetting(model, "output") ?? modelCapabilities(model)?.outputLimit;
  if (catalogLimit && catalogLimit > 0) return catalogLimit;
  const m = model.toLowerCase();
  if (/claude-(?:fable|opus|sonnet)-5(?:\b|[-.])/.test(m)) return 128000;
  if (m.includes("gpt-5.6")) return 128000;
  if (m.includes("gpt-6")) return 128000;
  if (m.includes("claude-haiku-4-5")) return 64000;
  if (m.includes("haiku")) return 8192;
  if (m.includes("opus")) return 32000;
  if (m.includes("sonnet")) return 64000;
  if (m.includes("gpt-5") || /\bo[134]\b/.test(m) || m.includes("codex")) return 32000;
  return 16384;
}

export function resolveMaxTokens(requested: number, model: string): number {
  return requested && requested > 0 ? requested : maxOutputFor(model);
}
