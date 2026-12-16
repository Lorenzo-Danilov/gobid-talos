import { describe, expect, test } from "bun:test";
import { inputAnswer, inputForm, selectAnswer, selectForm } from "../src/acp/elicitation.js";
import { supportsFormElicitation } from "../src/acp/v2.js";

describe("domande di Talos come moduli ACP", () => {
  test("select diventa una scelta con valori a indice, anche con etichette uguali", () => {
    const form = selectForm("Quale ramo?", ["main", "main", ""])!;
    expect(form.message).toBe("Quale ramo?");
    expect(form.requestedSchema).toEqual({ type: "object", required: ["answer"], properties: { answer: { type: "string", title: "Quale ramo?", oneOf: [{ const: "0", title: "main" }, { const: "1", title: "main" }, { const: "2", title: "-" }] } } });
    expect(selectForm("x", [])).toBeNull();
  });

  test("le risposte vengono validate", () => {
    expect(selectAnswer({ action: "accept", content: { answer: "1" } }, 3)).toBe(1);
    expect(selectAnswer({ action: "accept", content: { answer: "7" } }, 3)).toBeNull();
    expect(selectAnswer({ action: "decline" }, 3)).toBeNull();
    expect(selectAnswer(null, 3)).toBeNull();
    expect(inputAnswer({ action: "accept", content: { answer: "testo" } })).toBe("testo");
    expect(inputAnswer({ action: "accept", content: { answer: 3 } })).toBe("3");
    expect(inputAnswer({ action: "cancel" })).toBeNull();
    expect(inputForm("Nome?", "es. talos").requestedSchema).toEqual({ type: "object", required: ["answer"], properties: { answer: { type: "string", title: "Nome?", description: "es. talos" } } });
  });

  test("i moduli si usano solo se il client li dichiara", () => {
    expect(supportsFormElicitation({ clientCapabilities: { elicitation: { form: {} } } })).toBe(true);
    expect(supportsFormElicitation({ capabilities: { elicitation: { form: {} } } })).toBe(true);
    expect(supportsFormElicitation({ capabilities: { elicitation: { url: {} } } })).toBe(false);
    expect(supportsFormElicitation(undefined)).toBe(false);
  });
});
