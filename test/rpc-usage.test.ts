import { describe, expect, test } from "bun:test";
import { usageReport } from "../src/rpc/usage.js";
import type { SessionUsageRecord } from "../src/core/session-usage.js";

function record(sessionId: string, providerId: string, capturedAt: number, utilization?: number, tokens = 10): SessionUsageRecord {
  return {
    id: `${sessionId}-${capturedAt}`,
    sessionId,
    model: `${providerId}/m`,
    providerId,
    at: capturedAt,
    usage: { inputTokens: tokens, outputTokens: tokens / 2, costUsd: 0.5 },
    ...(utilization === undefined ? {} : { limits: { providerId, capturedAt, windows: [{ id: "5h", label: "Limite 5 ore", utilization }] } }),
  };
}

function reader(data: Record<string, SessionUsageRecord[]>) {
  return (_base: string, id: string) => ({ records: data[id] ?? [], incomplete: false });
}

describe("usageReport", () => {
  test("usa i limiti piu recenti del provider attivo e somma i consumi della sessione", () => {
    const read = reader({ s1: [record("s1", "claude-code", 1, 0.2), record("s1", "openai", 9, 0.9), record("s1", "claude-code", 5, 0.4, 20)] });
    const report = usageReport("/d", "s1", "claude-code/opus", () => [], read);
    expect(report.providerId).toBe("claude-code");
    expect(report.limits?.windows[0]?.utilization).toBe(0.4);
    expect(report.session).toEqual({ requests: 3, inputTokens: 40, outputTokens: 20, cacheReadTokens: 0, costUsd: 1.5 });
  });

  test("senza limiti nella sessione guarda le sessioni recenti", () => {
    const read = reader({ nuova: [record("nuova", "claude-code", 1)], vecchia: [record("vecchia", "claude-code", 3, 0.7)] });
    const report = usageReport("/d", "nuova", "claude-code/opus", () => ["nuova", "vecchia"], read);
    expect(report.limits?.capturedAt).toBe(3);
    expect(report.session.requests).toBe(1);
  });

  test("nessun dato: limiti nulli e consumi a zero", () => {
    const report = usageReport("/d", "x", "local", () => [], reader({}));
    expect(report).toEqual({ providerId: null, limits: null, session: { requests: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, costUsd: 0 } });
  });
});
