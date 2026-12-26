import { switchedOn } from "../core/values.js";

export const ADVISOR_BETA = "advisor-tool-2026-03-01";
export const ADVISOR_TOOL_TYPE = "advisor_20260301";
export const ADVISOR_TOOL_NAME = "advisor";

export const ADVISOR_PROVIDERS: readonly string[] = ["anthropic", "claude-code"];

export const ADVISOR_ALIASES: Readonly<Record<string, string>> = {
  fable: "claude-fable-5-2",
  opus: "claude-opus-5-5",
  sonnet: "claude-sonnet-5-6",
  haiku: "claude-haiku-5-5",
};

const OFF = new Set(["", "off", "none", "no", "false", "0"]);

export function advisorDisabled(env: NodeJS.ProcessEnv): boolean {
  return ["TALOS_DISABLE_ADVISOR_TOOL", "CLAUDE_CODE_DISABLE_ADVISOR_TOOL"]
    .some(key => switchedOn(env[key]));
}

export function resolveAdvisorModel(value: string | undefined): string | null {
  const raw = String(value ?? "").trim().toLowerCase();
  if (OFF.has(raw)) return null;
  const id = raw.replace(/^(anthropic|claude-code)\//, "");
  if (ADVISOR_ALIASES[id]) return ADVISOR_ALIASES[id]!;
  return /^claude-[a-z]+-[0-9][a-z0-9-]*$/.test(id) ? id : null;
}

type Family = "haiku" | "sonnet" | "opus" | "fable";
interface ModelRank { readonly family: Family; readonly version: number }

export function advisorModelRank(model: string): ModelRank | null {
  const m = /^(?:[a-z-]+\/)?claude-(haiku|sonnet|opus|fable)-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?(?:\[1m\])?$/i.exec(model.trim());
  if (!m) return null;
  return { family: m[1]!.toLowerCase() as Family, version: Number(m[2]) + (m[3] ? Number(m[3]) / 10 : 0) };
}

export function advisorSupportsMain(main: string): boolean {
  const r = advisorModelRank(main);
  if (!r) return false;
  if (r.family === "fable") return true;
  if (r.family === "haiku") return r.version === 4.5 || r.version >= 5.5;
  return r.version >= 4.6;
}

export function canAdvise(advisor: string): boolean {
  const r = advisorModelRank(advisor);
  if (!r) return false;
  if (r.family === "haiku") return r.version >= 5.5;
  return r.family === "fable" || r.version >= 4.6;
}

export function advisorAccepted(main: string, advisor: string): boolean {
  const m = advisorModelRank(main), a = advisorModelRank(advisor);
  if (!m || !a || !advisorSupportsMain(main) || !canAdvise(advisor)) return false;
  const is = (family: Family, min = 0) => a.family === family && a.version >= min;
  const haiku55 = is("haiku", 5.5);
  if (m.family === "fable") return is("fable", m.version);
  if (a.family === "fable") return true;
  if (m.family === "opus" && m.version >= 5) return is("opus", 5);
  if (m.family === "sonnet" && m.version >= 5.5) return is("opus", 5) || is("sonnet", m.version);
  if (m.family === "opus" && m.version >= 4.7) return is("opus", 4.7) || is("sonnet", 5.5);
  if ((m.family === "sonnet" && m.version >= 5) || (m.family === "haiku" && m.version >= 5.5))
    return is("opus", 4.7) || is("sonnet", 5) || haiku55;
  if (m.family === "opus") return is("opus") || is("sonnet", 5) || haiku55;
  return is("opus") || is("sonnet") || haiku55;
}

export function advisorFor(main: string, advisorModel: string | undefined): string | null {
  const advisor = resolveAdvisorModel(advisorModel);
  return advisor && advisorAccepted(main, advisor) ? advisor : null;
}

export function advisorToolDefinition(model: string): Record<string, unknown> {
  return { type: ADVISOR_TOOL_TYPE, name: ADVISOR_TOOL_NAME, model };
}

export function isAdvisorRefusal(status: number, detail: string): boolean {
  return status >= 400 && status < 500 && status !== 429 && /advisor/i.test(detail);
}

export type AdvisorEvent =
  | { readonly phase: "start" }
  | { readonly phase: "reviewed"; readonly text?: string }
  | { readonly phase: "declined"; readonly text?: string }
  | { readonly phase: "unavailable"; readonly code: string };

export function advisorResultEvent(block: Record<string, unknown>): AdvisorEvent {
  const content = (block["content"] ?? {}) as Record<string, unknown>;
  const type = String(content["type"] ?? "");
  if (type === "advisor_tool_result_error") return { phase: "unavailable", code: String(content["error_code"] ?? "unknown") };
  const text = typeof content["text"] === "string" && content["text"].trim() ? content["text"].trim() : undefined;
  if (content["stop_reason"] === "refusal") return { phase: "declined", ...(text ? { text } : {}) };
  return { phase: "reviewed", ...(text ? { text } : {}) };
}
