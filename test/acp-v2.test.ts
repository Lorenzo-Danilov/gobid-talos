import { describe, expect, test } from "bun:test";
import { ACP_PLAN_ID, AcpV2Translator, isV2Request, v2ConfigOptions } from "../src/acp/v2.js";

describe("traduttore ACP v2", () => {
  test("riconosce la richiesta v2", () => {
    expect(isV2Request({ protocolVersion: 2 })).toBe(true);
    expect(isV2Request({ protocolVersion: 1 })).toBe(false);
    expect(isV2Request(undefined)).toBe(false);
  });

  test("assegna messageId per segmento e li cambia dopo un tool", () => {
    const t = new AcpV2Translator("s");
    const a = t.translate({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: "a" } });
    const b = t.translate({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: "b" } });
    t.translate({ sessionUpdate: "tool_call", toolCallId: "x", status: "in_progress" });
    const c = t.translate({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: "c" } });
    expect(a!["messageId"]).toBe(b!["messageId"]);
    expect(c!["messageId"]).not.toBe(a!["messageId"]);
  });

  test("converte tool_call, plan, modalita' e opzioni", () => {
    const t = new AcpV2Translator("s");
    expect(t.translate({ sessionUpdate: "tool_call", toolCallId: "x" })).toEqual({ sessionUpdate: "tool_call_update", toolCallId: "x" });
    expect(t.translate({ sessionUpdate: "plan", entries: [{ content: "a", priority: "medium", status: "pending" }] }))
      .toEqual({ sessionUpdate: "plan_update", plan: { type: "items", planId: ACP_PLAN_ID, entries: [{ content: "a", priority: "medium", status: "pending" }] } });
    expect(t.translate({ sessionUpdate: "plan", entries: [] })).toEqual({ sessionUpdate: "plan_removed", planId: ACP_PLAN_ID });
    expect(t.translate({ sessionUpdate: "current_mode_update", currentModeId: "plan" })).toBeNull();
    expect(t.translate({ sessionUpdate: "config_option_update", configOptions: [{ id: "model", type: "select" }] }))
      .toEqual({ sessionUpdate: "config_option_update", configOptions: [{ configId: "model", type: "select" }] });
    expect(v2ConfigOptions([{ id: "effort", category: "thought_level" } as never])).toEqual([{ configId: "effort", category: "thought_level" }]);
  });

  test("nel replay usa messaggi completi", () => {
    const t = new AcpV2Translator("s");
    expect(t.translate({ sessionUpdate: "user_message_chunk", messageId: "r1", content: { type: "text", text: "ciao" } }, true))
      .toEqual({ sessionUpdate: "user_message", messageId: "r1", content: [{ type: "text", text: "ciao" }] });
    expect(t.translate({ sessionUpdate: "agent_message_chunk", messageId: "r2", content: { type: "text", text: "ok" } }, true))
      .toEqual({ sessionUpdate: "agent_message", messageId: "r2", content: [{ type: "text", text: "ok" }] });
  });
});
