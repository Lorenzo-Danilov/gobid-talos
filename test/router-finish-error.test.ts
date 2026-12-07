import { describe, expect, test } from "bun:test";
import { routerFailureMessage } from "../src/providers/openai-compat.js";
import { DEFAULT_RETRY, RetryProvider, isTransientError, isUpstreamRouterError } from "../src/providers/retry.js";

describe("stream chiuso con finish_reason error", () => {
  test("il messaggio spiega cosa e successo, senza gergo", () => {
    const m = routerFailureMessage({ finish_reason: "error" }, {});
    expect(m).toContain("modello a monte");
    expect(m).not.toContain("finish_reason");
    expect(m).not.toContain("non supportato");
  });

  test("il dettaglio del provider viene riportato quando c'e", () => {
    const m = routerFailureMessage(
      { error: { message: "Provider returned error", code: 429 } },
      {},
    );
    expect(m).toContain("Provider returned error");
    expect(m).toContain("429");
  });

  test("il dettaglio si legge anche dal livello evento o dal motivo nativo", () => {
    expect(routerFailureMessage({}, { error: "rate limited upstream" })).toContain("rate limited upstream");
    expect(routerFailureMessage({ native_finish_reason: "ERROR_CODE_5" }, {})).toContain("ERROR_CODE_5");
  });

  test("senza alcun dettaglio lo dice, invece di inventare", () => {
    expect(routerFailureMessage(undefined, {})).toContain("non ha dato un motivo");
  });

  test("il messaggio dice che un nuovo tentativo puo cambiare modello", () => {
    expect(routerFailureMessage({}, {})).toContain("un altro modello");
  });
});

describe("classificazione per il retry", () => {
  test("il fallimento upstream e ritentabile", () => {
    const m = routerFailureMessage({}, {});
    expect(isUpstreamRouterError(m)).toBe(true);
    expect(isTransientError(m)).toBe(true);
  });

  test("un errore di quota NON diventa ritentabile per sbaglio", () => {
    expect(isUpstreamRouterError("insufficient credits on your account")).toBe(false);
    expect(isUpstreamRouterError("")).toBe(false);
  });
});

describe("il retry ci prova davvero", () => {

  function providerCheFallisceUnaVolta() {
    let chiamate = 0;
    return {
      chiamate: () => chiamate,
      provider: {
        id: "openrouter",
        async complete() {
          chiamate += 1;
          if (chiamate === 1) {
            return { text: routerFailureMessage({}, {}), toolCalls: [], stopReason: "error" as const };
          }
          return { text: "fatto", toolCalls: [], stopReason: "end" as const };
        },
      },
    };
  }

  test("un fallimento upstream viene ritentato e il turno riesce", async () => {
    const finto = providerCheFallisceUnaVolta();
    const attivita: string[] = [];
    const retry = new RetryProvider(finto.provider as never, { ...DEFAULT_RETRY, maxRetries: 3, baseDelayMs: 1 });
    const turno = await retry.complete({
      system: "", model: "openrouter/free", tools: [], messages: [],
      signal: new AbortController().signal,
      onActivity: (m: string) => attivita.push(m),
    } as never);

    expect(finto.chiamate()).toBe(2);
    expect(turno.stopReason).toBe("end");
    expect(turno.text).toBe("fatto");
    expect(attivita.some((m) => /modello a monte/.test(m))).toBe(true);
  });
});
