import { describe, expect, test } from "bun:test";
import { RpcProgressRelay, type RpcProgress } from "../src/rpc/progress.js";
import type { AgentEvent } from "../src/core/types.js";

function delta(chunk: string, index = 0, name = "write_file"): AgentEvent {
  return { type: "tool_delta", id: `c${index}`, name, index, delta: chunk };
}

function relay() {
  let now = 1000;
  const sent: RpcProgress[] = [];
  const value = new RpcProgressRelay((progress) => sent.push(progress), () => now, 120);
  return { value, sent, advance: (ms: number) => { now += ms; } };
}

describe("RpcProgressRelay", () => {
  test("assorbe i tool_delta e annuncia il file in preparazione", () => {
    const { value, sent } = relay();
    value.observe({ type: "turn_start", turn: 1 });
    expect(value.observe(delta('{"path":"src/a.ts","content":"'))).toBe(true);
    value.flush();
    expect(sent.at(-1)?.files).toEqual([{ path: "src/a.ts", operation: "write" }]);
    expect(sent.at(-1)?.activity).toContain("src/a.ts");
    expect(sent.at(-1)?.phase).toBe("tool");
  });

  test("non ripete lo stesso stato fra un intervallo e l'altro", async () => {
    const { value, sent, advance } = relay();
    value.observe({ type: "turn_start", turn: 1 });
    value.observe(delta('{"path":"src/a.ts","content":"'));
    value.flush();
    const before = sent.length;
    for (let i = 0; i < 200; i += 1) value.observe(delta("x".repeat(50)));
    advance(200);
    value.observe(delta("y"));
    expect(sent.length).toBe(before);
    value.flush();
    expect(sent.length).toBe(before + 1);
    expect(sent.at(-1)!.tokens).toBeGreaterThan(2000);
    value.flush();
    expect(sent.length).toBe(before + 1);
  });

  test("il tool_call chiude subito la preparazione e lascia passare gli altri eventi", () => {
    const { value, sent } = relay();
    value.observe({ type: "turn_start", turn: 1 });
    value.observe(delta('{"command":"ls"}', 0, "bash"));
    const call: AgentEvent = { type: "tool_call", call: { type: "tool_call", id: "c0", name: "bash", input: { command: "ls" } } };
    expect(value.observe(call)).toBe(false);
    expect(sent.at(-1)?.activity).toBeNull();
    expect(value.observe({ type: "text", delta: "ciao" })).toBe(false);
  });
});
