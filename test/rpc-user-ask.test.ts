import { describe, expect, test } from "bun:test";
import { createRpcAsk, parseComputerUse, type RpcComputerUse } from "../src/rpc/user-ask.js";
import { modeAwareConfirm, type RpcPermModeHost } from "../src/rpc/perm-modes.js";
import { COMPUTER_USE_CONSENT } from "../src/tools/capabilities.js";
import type { TalosPermMode } from "../src/core/config.js";

const QUESTION = "Computer Use può leggere lo schermo e controllare mouse/tastiera per questa sessione. Autorizzi?";
const CONSENT_OPTIONS = [COMPUTER_USE_CONSENT, "Nega"];

function harness(mode: TalosPermMode, computerUse: RpcComputerUse = "ask", answer = false) {
  const asked: string[] = [];
  const host: RpcPermModeHost = { get: () => mode, set: () => {}, bypassLevel: () => undefined };
  const confirm = modeAwareConfirm(host, async (action) => { asked.push(action); return answer; }, () => {});
  const ui: string[] = [];
  const ask = createRpcAsk({
    computerUse: () => computerUse,
    confirm,
    select: async (question, options) => { ui.push(`select:${question}:${options.join("|")}`); return options[1] ?? null; },
    input: async (question) => { ui.push(`input:${question}`); return "risposta"; },
  });
  return { ask, asked, ui };
}

describe("ask RPC: consenso computer use", () => {
  test("in bypassPermissions il consenso e' dato senza chiedere", async () => {
    const { ask, asked, ui } = harness("bypassPermissions");
    expect(await ask(QUESTION, CONSENT_OPTIONS)).toBe(COMPUTER_USE_CONSENT);
    expect(asked).toEqual([]);
    expect(ui).toEqual([]);
  });

  test("con computer use sempre consentito non chiede in nessuna modalita'", async () => {
    for (const mode of ["normal", "plan", "dontAsk"] as const) {
      const { ask, asked } = harness(mode, "always");
      expect(await ask(QUESTION, CONSENT_OPTIONS)).toBe(COMPUTER_USE_CONSENT);
      expect(asked).toEqual([]);
    }
  });

  test("in normal passa dalla scheda permesso della chat", async () => {
    const allowed = harness("normal", "ask", true);
    expect(await allowed.ask(QUESTION, CONSENT_OPTIONS)).toBe(COMPUTER_USE_CONSENT);
    expect(allowed.asked).toEqual(["computer_use"]);
    const denied = harness("normal", "ask", false);
    expect(await denied.ask(QUESTION, CONSENT_OPTIONS)).toBe("Nega");
  });

  test("in dontAsk e plan il consenso e' negato senza chiedere", async () => {
    for (const mode of ["dontAsk", "plan"] as const) {
      const { ask, asked } = harness(mode);
      expect(await ask(QUESTION, CONSENT_OPTIONS)).toBe("Nega");
      expect(asked).toEqual([]);
    }
  });

  test("una richiesta annullata non concede nulla", async () => {
    const { ask } = harness("bypassPermissions");
    const controller = new AbortController();
    controller.abort();
    expect(await ask(QUESTION, CONSENT_OPTIONS, controller.signal)).toBeNull();
  });
});

describe("ask RPC: domande normali", () => {
  test("con opzioni usa la scelta dell'estensione, senza opzioni il campo di testo", async () => {
    const { ask, ui, asked } = harness("bypassPermissions");
    expect(await ask("Quale?", ["A", "B"])).toBe("B");
    expect(await ask("Nome?")).toBe("risposta");
    expect(ui).toEqual(["select:Quale?:A|B", "input:Nome?"]);
    expect(asked).toEqual([]);
  });

  test("parseComputerUse accetta solo ask e always", () => {
    expect(parseComputerUse("ask")).toBe("ask");
    expect(parseComputerUse("always")).toBe("always");
    expect(parseComputerUse("sempre")).toBeNull();
    expect(parseComputerUse(true)).toBeNull();
  });
});

test("dove non si possono segnare piu' risposte la domanda diventa libera con l'elenco", async () => {
  const { ask, ui } = harness("normal");
  expect(await ask("Quali?", ["A", "B"], undefined, { multiple: true })).toBe("risposta");
  expect(ui).toEqual(["input:Quali?\n1. A\n2. B\nPuoi indicarne più di una."]);
});
