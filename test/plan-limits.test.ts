import { describe, expect, test } from "bun:test";
import { planLimitsFromHeaders } from "../src/providers/plan-limits.js";

function headersOf(map: Record<string, string>) {
  const entries = new Map(Object.entries(map).map(([k, v]) => [k.toLowerCase(), v]));
  return {
    get: (name: string) => entries.get(name.toLowerCase()) ?? null,
    forEach: (cb: (value: string, key: string) => void) => {
      for (const [k, v] of entries) cb(v, k);
    },
  };
}

describe("planLimitsFromHeaders", () => {
  test("finestre unified Claude Code (5h + settimanali) con utilization e reset", () => {
    const limits = planLimitsFromHeaders("claude-code", headersOf({
      "anthropic-ratelimit-unified-status": "allowed",
      "anthropic-ratelimit-unified-reset": "2026-07-25T14:00:00Z",
      "anthropic-ratelimit-unified-5h-utilization": "0.16",
      "anthropic-ratelimit-unified-5h-reset": "2026-07-25T03:00:00Z",
      "anthropic-ratelimit-unified-7d-utilization": "0.18",
      "anthropic-ratelimit-unified-7d_opus-utilization": "0.28",
    }), 1000);
    expect(limits).not.toBeNull();
    expect(limits!.providerId).toBe("claude-code");
    const w5h = limits!.windows.find((w) => w.id === "5h");
    expect(w5h?.label).toBe("Limite 5 ore");
    expect(w5h?.utilization).toBeCloseTo(0.16);
    expect(w5h?.resetAt).toBe(Date.parse("2026-07-25T03:00:00Z"));
    expect(limits!.windows.find((w) => w.id === "7d")?.utilization).toBeCloseTo(0.18);
    expect(limits!.windows.find((w) => w.id === "7d_opus")?.utilization).toBeCloseTo(0.28);
  });

  test("rate limit standard API key: utilization derivata da limit/remaining", () => {
    const limits = planLimitsFromHeaders("anthropic", headersOf({
      "anthropic-ratelimit-requests-limit": "50",
      "anthropic-ratelimit-requests-remaining": "40",
      "anthropic-ratelimit-requests-reset": "2026-07-25T00:01:00Z",
      "anthropic-ratelimit-input-tokens-limit": "100000",
      "anthropic-ratelimit-input-tokens-remaining": "25000",
    }));
    const req = limits!.windows.find((w) => w.id === "requests");
    expect(req?.utilization).toBeCloseTo(0.2);
    expect(req?.remaining).toBe(40);
    const inTok = limits!.windows.find((w) => w.id === "input-tokens");
    expect(inTok?.utilization).toBeCloseTo(0.75);
  });

  test("header x-ratelimit-* stile OpenAI", () => {
    const limits = planLimitsFromHeaders("openai", headersOf({
      "x-ratelimit-limit-requests": "500",
      "x-ratelimit-remaining-requests": "499",
      "x-ratelimit-limit-tokens": "30000",
      "x-ratelimit-remaining-tokens": "29500",
    }));
    expect(limits!.windows.map((w) => w.id).sort()).toEqual(["requests", "tokens"]);
  });

  test("nessun header rilevante -> null", () => {
    expect(planLimitsFromHeaders("ollama", headersOf({ "content-type": "application/json" }))).toBeNull();
  });

  test("reset in epoch secondi convertito in ms", () => {
    const limits = planLimitsFromHeaders("claude-code", headersOf({
      "anthropic-ratelimit-unified-5h-utilization": "0.5",
      "anthropic-ratelimit-unified-5h-reset": "1790000000",
    }));
    expect(limits!.windows[0]!.resetAt).toBe(1790000000 * 1000);
  });
});
