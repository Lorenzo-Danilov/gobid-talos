import { describe, expect, test } from "bun:test";
import { retireStaleAttachments } from "../src/providers/attachment-history.js";
import { toAnthropicMessages } from "../src/providers/anthropic.js";
import { toResponsesInput } from "../src/providers/openai-oauth.js";
import type { Message } from "../src/core/types.js";

const audio = { type: "attachment" as const, kind: "audio" as const, mime: "audio/wav", data: "UklGRg==", filename: "voce.wav" };
const history: Message[] = [
  { role: "user", content: [{ type: "text", text: "senti" }, audio] },
  { role: "assistant", content: [{ type: "text", text: "non posso" }] },
  { role: "user", content: [{ type: "text", text: "ok, allora rispondi" }] },
];
const request = (messages: Message[]) => ({ model: "claude-opus-5-5", system: "", messages, tools: [] }) as never;

describe("allegati non supportati nella cronologia", () => {
  test("restano solo nel messaggio corrente, nei precedenti diventano una nota", () => {
    const retired = retireStaleAttachments(history, (part) => part.kind === "audio");
    expect(retired[0]!.content[1]).toEqual({ type: "text", text: "[Allegato audio voce.wav non inviato: il modello attuale non lo supporta]" });
    expect(retired[2]).toBe(history[2]);
    const current = retireStaleAttachments(history.slice(0, 1), (part) => part.kind === "audio");
    expect(current[0]!.content[1]).toEqual(audio);
    expect(retireStaleAttachments(history.slice(0, 1), (part) => part.kind === "audio", false)[0]!.content[1]).not.toEqual(audio);
  });

  test("Anthropic rifiuta l'audio nel prompt nuovo ma non blocca le turn successive", () => {
    expect(() => toAnthropicMessages(request(history.slice(0, 1)))).toThrow(/audio/);
    const sent = JSON.stringify(toAnthropicMessages(request(history)));
    expect(sent).toContain("non inviato");
    expect(sent).not.toContain("UklGRg==");
  });

  test("anche ChatGPT Responses non resta bloccato dopo un audio", () => {
    expect(() => toResponsesInput(request(history.slice(0, 1)))).toThrow(/audio/);
    expect(JSON.stringify(toResponsesInput(request(history)))).toContain("non inviato");
  });
});
