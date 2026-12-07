import { describe, expect, test } from "bun:test";
import { historyEntries, historyOf, HISTORY_MAX_ENTRIES, HISTORY_MAX_OUTPUT } from "../src/rpc/history.js";
import type { Message } from "../src/core/types.js";

const conversation: Message[] = [
  { role: "user", content: [{ type: "text", text: "leggi il parser" }] },
  { role: "assistant", content: [{ type: "text", text: "Lo apro." }, { type: "tool_call", id: "c1", name: "read_file", input: { path: "src/p.ts" } }] },
  { role: "tool", content: [{ type: "tool_result", callId: "c1", output: "x".repeat(HISTORY_MAX_OUTPUT + 10), isError: false }] },
  { role: "user", isMeta: true, content: [{ type: "text", text: "contesto interno" }] },
  { role: "user", origin: { kind: "system" }, content: [{ type: "text", text: "steer di sistema" }] },
  { role: "assistant", content: [{ type: "text", text: "Fatto." }] },
];

describe("historyEntries", () => {
  test("trascrive messaggi, strumenti e risultati senza le parti nascoste", () => {
    const entries = historyEntries(conversation);
    expect(entries.map((entry) => entry.kind)).toEqual(["user", "assistant", "tool_call", "tool_result", "assistant"]);
    expect(entries[2]).toEqual({ kind: "tool_call", id: "c1", name: "read_file", input: { path: "src/p.ts" } });
    const result = entries[3] as { output: string };
    expect(result.output.length).toBe(HISTORY_MAX_OUTPUT + 4);
  });

  test("historyOf tiene solo la coda delle conversazioni lunghe", () => {
    const long: Message[] = Array.from({ length: HISTORY_MAX_ENTRIES + 5 }, (_, index) => ({ role: "user", content: [{ type: "text", text: `m${index}` }] }));
    const history = historyOf({ id: "s-1", name: "Parser", history: () => long });
    expect(history.sessionId).toBe("s-1");
    expect(history.name).toBe("Parser");
    expect(history.truncated).toBe(true);
    expect(history.entries).toHaveLength(HISTORY_MAX_ENTRIES);
    expect(history.entries[0]).toEqual({ kind: "user", text: "m5" });
  });
});
