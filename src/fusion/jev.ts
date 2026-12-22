import { readOpenRouterCreds } from "../providers/openrouter-auth.js";

export type JevQuestion =
  | { readonly type: "noul"; readonly instructions: string | object }
  | { readonly type: "choice"; readonly instructions: string | object; readonly criteria: Readonly<Record<string, string | object>> };

export type JevAnswer =
  | { readonly type: "noul"; readonly noul: number }
  | { readonly type: "choice"; readonly choice: string; readonly probabilities: Readonly<Record<string, number>>; readonly confidence: number };

export interface JevResult {
  readonly model: string;
  readonly answers: Readonly<Record<string, JevAnswer>>;
  readonly inputTokens: number;
  readonly latencyMs: number;
}

export type JevFailure =
  | "unavailable" | "not_entitled" | "rejected" | "rate_limited" | "http" | "transport" | "timeout" | "invalid" | "budget";

export type JevOutcome = { readonly ok: true; readonly result: JevResult } | { readonly ok: false; readonly reason: JevFailure; readonly status?: number };

export interface JevTransport {
  readonly kind: "openrouter" | "openai-decisions";
  readonly url: string;
  readonly model: string;
  readonly authorization: string;
}

export interface JevClient {
  readonly transport: JevTransport | null;
  ask(state: unknown, questions: Readonly<Record<string, JevQuestion>>, signal?: AbortSignal): Promise<JevOutcome>;
}

type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

const OPENROUTER_URL = "https://openrouter.ai/api/v1/systemone";
const OPENROUTER_MODEL = "typesafe/jev-1.13";
const OPENAI_DECISIONS_URL = "https://api.openai.com/v1/decisions";
const OPENAI_DECISIONS_PREFIX = "openai/";
export const OPENAI_DECISIONS_MODEL = "openai/gpt-6-luna";
const MAX_REQUEST_BYTES = 90_000;
const MAX_RESPONSE_BYTES = 64_000;

function envText(env: NodeJS.ProcessEnv, name: string): string {
  return String(env[name] ?? "").trim();
}

export function isOpenAiDecisionModel(model: string | undefined): boolean {
  return String(model ?? "").trim().toLowerCase().startsWith(OPENAI_DECISIONS_PREFIX);
}

export function resolveJevTransport(env: NodeJS.ProcessEnv): JevTransport | null {
  const model = envText(env, "TALOS_JEV_MODEL");
  const dedicated = envText(env, "TALOS_JEV_API_KEY");
  if (isOpenAiDecisionModel(model)) {
    const key = dedicated || envText(env, "OPENAI_API_KEY") || envText(env, "TALOS_OPENAI_API_KEY");
    if (!key) return null;
    return { kind: "openai-decisions", url: envText(env, "TALOS_JEV_URL") || OPENAI_DECISIONS_URL,
      model: model.slice(OPENAI_DECISIONS_PREFIX.length), authorization: `Bearer ${key}` };
  }
  const key = dedicated || readOpenRouterCreds(env)?.apiKey || "";
  if (!key) return null;
  return { kind: "openrouter", url: envText(env, "TALOS_JEV_URL") || OPENROUTER_URL,
    model: model || OPENROUTER_MODEL, authorization: `Bearer ${key}` };
}

function instructionText(value: string | object): string {
  return typeof value === "string" ? value : JSON.stringify(value);
}

export function openAiDecisionsBody(model: string, state: unknown, questions: Readonly<Record<string, JevQuestion>>): Record<string, unknown> {
  const evidence = state !== null && typeof state === "object"
    ? { type: "input_json", data: state }
    : { type: "input_text", text: typeof state === "string" ? state : JSON.stringify(state ?? null) };
  return {
    model,
    input: [{ role: "user", content: [evidence] }],
    questions: Object.entries(questions).map(([name, question]) => question.type === "noul"
      ? { type: "predicate", name, instructions: instructionText(question.instructions) }
      : { type: "choice", name, instructions: instructionText(question.instructions),
        choices: Object.entries(question.criteria).map(([value, description]) => ({ value, description: instructionText(description) })) }),
  };
}

export function fromOpenAiDecisions(body: unknown): unknown {
  if (!body || typeof body !== "object") return null;
  const raw = body as Record<string, unknown>;
  if (!Array.isArray(raw["answers"])) return null;
  const answers: Record<string, unknown> = {};
  for (const item of raw["answers"] as unknown[]) {
    if (!item || typeof item !== "object") continue;
    const answer = item as Record<string, unknown>;
    const name = answer["name"];
    if (typeof name !== "string") continue;
    if (answer["type"] === "predicate") answers[name] = { type: "noul", noul: answer["probability"] };
    else if (answer["type"] === "choice" && Array.isArray(answer["probabilities"])) {
      const probabilities: Record<string, unknown> = {};
      for (const entry of answer["probabilities"] as unknown[]) {
        const row = entry && typeof entry === "object" ? entry as Record<string, unknown> : {};
        if (typeof row["value"] === "string") probabilities[row["value"]] = row["probability"];
      }
      answers[name] = { type: "choice", choice: answer["choice"], probabilities, confidence: answer["confidence"] };
    }
  }
  return { model: raw["model"], answers, usage: raw["usage"] };
}

function probability(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 1 ? value : null;
}

export function parseJevResponse(body: unknown, questions: Readonly<Record<string, JevQuestion>>): Omit<JevResult, "latencyMs"> | null {
  if (!body || typeof body !== "object") return null;
  const raw = body as Record<string, unknown>;
  const answers = raw["answers"];
  if (typeof raw["model"] !== "string" || !answers || typeof answers !== "object") return null;
  const parsed: Record<string, JevAnswer> = {};
  for (const [id, question] of Object.entries(questions)) {
    const answer = (answers as Record<string, unknown>)[id] as Record<string, unknown> | undefined;
    if (!answer || answer["type"] !== question.type) return null;
    if (question.type === "noul") {
      const noul = probability(answer["noul"]);
      if (noul === null) return null;
      parsed[id] = { type: "noul", noul };
      continue;
    }
    const probs = answer["probabilities"] as Record<string, unknown> | undefined;
    const confidence = probability(answer["confidence"]);
    const choice = answer["choice"];
    if (!probs || typeof probs !== "object" || confidence === null || typeof choice !== "string") return null;
    const labels = Object.keys(question.criteria);
    if (Object.keys(probs).length !== labels.length) return null;
    const clean: Record<string, number> = {};
    let sum = 0;
    for (const label of labels) {
      const p = probability(probs[label]);
      if (p === null) return null;
      clean[label] = p;
      sum += p;
    }
    if (Math.abs(sum - 1) > 0.02 || !(choice in clean)) return null;
    if (labels.some(label => clean[label]! > clean[choice]! + 1e-9)) return null;
    parsed[id] = { type: "choice", choice, probabilities: clean, confidence };
  }
  const usage = raw["usage"] as Record<string, unknown> | undefined;
  const inputTokens = typeof usage?.["input_tokens"] === "number" ? usage["input_tokens"] : 0;
  return { model: raw["model"], answers: parsed, inputTokens };
}

function failureFor(status: number): JevFailure {
  if (status === 401) return "rejected";
  if (status === 402 || status === 403) return "not_entitled";
  if (status === 429 || status === 529) return "rate_limited";
  return "http";
}

export function createJevClient(env: NodeJS.ProcessEnv, opts: {
  readonly transport?: JevTransport | null;
  readonly fetchImpl?: FetchLike;
  readonly timeoutMs?: number;
  readonly budget?: number;
} = {}): JevClient {
  const transport = opts.transport !== undefined ? opts.transport : resolveJevTransport(env);
  const fetchImpl = opts.fetchImpl ?? (globalThis.fetch as FetchLike);
  const timeoutMs = opts.timeoutMs ?? (Number(env["TALOS_JEV_TIMEOUT_MS"]) || 8_000);
  let remaining = opts.budget ?? (Number(env["TALOS_JEV_BUDGET"]) || 64);
  return {
    transport,
    async ask(state, questions, signal) {
      if (!transport) return { ok: false, reason: "unavailable" };
      if (remaining <= 0) return { ok: false, reason: "budget" };
      const decisions = transport.kind === "openai-decisions";
      const body = JSON.stringify(decisions ? openAiDecisionsBody(transport.model, state, questions) : { model: transport.model, state, questions });
      if (Buffer.byteLength(body) > MAX_REQUEST_BYTES) return { ok: false, reason: "invalid" };
      remaining -= 1;
      const controller = new AbortController();
      const abort = (): void => controller.abort();
      signal?.addEventListener("abort", abort, { once: true });
      const timer = setTimeout(abort, timeoutMs);
      const started = Date.now();
      try {
        const response = await fetchImpl(transport.url, {
          method: "POST", redirect: "error", signal: controller.signal,
          headers: { Authorization: transport.authorization, "Content-Type": "application/json" }, body,
        });
        if (!response.ok) return { ok: false, reason: failureFor(response.status), status: response.status };
        const text = await response.text();
        if (text.length > MAX_RESPONSE_BYTES) return { ok: false, reason: "invalid" };
        let json: unknown;
        try { json = JSON.parse(text); } catch { return { ok: false, reason: "invalid" }; }
        const parsed = parseJevResponse(decisions ? fromOpenAiDecisions(json) : json, questions);
        if (!parsed) return { ok: false, reason: "invalid" };
        return { ok: true, result: { ...parsed, latencyMs: Date.now() - started } };
      } catch {
        return { ok: false, reason: controller.signal.aborted && !signal?.aborted ? "timeout" : "transport" };
      } finally {
        clearTimeout(timer);
        signal?.removeEventListener("abort", abort);
      }
    },
  };
}
