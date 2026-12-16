import { describe, expect, test } from "bun:test";
import { clipToolOutput, planEntries, promptText, stopReasonOf, toolCallStart, toolKind, ACP_TOOL_OUTPUT_MAX, sessionModes } from "../src/acp/translate.js";
import { modelInfo } from "../src/acp/session.js";

describe("traduzione ACP", () => {
  test("classifica gli strumenti per tipo", () => {
    expect(toolKind("bash")).toBe("execute");
    expect(toolKind("read_file")).toBe("read");
    expect(toolKind("edit_file")).toBe("edit");
    expect(toolKind("write_file")).toBe("edit");
    expect(toolKind("grep")).toBe("search");
    expect(toolKind("web_fetch")).toBe("fetch");
    expect(toolKind("qualcosa")).toBe("other");
  });

  test("costruisce titolo e posizioni della chiamata", () => {
    const start = toolCallStart({ id: "t1", name: "edit_file", input: { path: "/repo/a.ts", old: "x" } });
    expect(start).toEqual({
      toolCallId: "t1",
      title: "edit_file: /repo/a.ts",
      kind: "edit",
      status: "in_progress",
      rawInput: { path: "/repo/a.ts", old: "x" },
      locations: [{ path: "/repo/a.ts" }],
    });
    expect(toolCallStart({ id: "t2", name: "bash", input: { command: "ls\n  -la" } }).title).toBe("bash: ls -la");
  });

  test("unisce i blocchi del prompt in testo", () => {
    const text = promptText([
      { type: "text", text: "spiega" },
      { type: "resource_link", uri: "file:///home/u/a.ts", name: "a.ts" },
      { type: "resource_link", uri: "file:///C:/Users/u/b.ts", name: "b.ts" },
      { type: "resource", resource: { uri: "file:///x.md", text: "contenuto" } },
      { type: "image" },
    ]);
    expect(text).toBe("spiega\n\n@/home/u/a.ts\n\n@C:/Users/u/b.ts\n\n<context uri=\"file:///x.md\">\ncontenuto\n</context>");
  });

  test("mappa motivi di arresto e stati del piano", () => {
    expect(stopReasonOf("end")).toBe("end_turn");
    expect(stopReasonOf("max_tokens")).toBe("max_tokens");
    expect(planEntries([{ title: "G", tasks: [{ title: "a", status: "running" }, { title: "b", status: "completed" }, { title: "c", status: "pending" }] }]))
      .toEqual([
        { content: "a", priority: "medium", status: "in_progress" },
        { content: "b", priority: "medium", status: "completed" },
        { content: "c", priority: "medium", status: "pending" },
      ]);
  });

  test("taglia l'output lungo degli strumenti", () => {
    const long = "x".repeat(ACP_TOOL_OUTPUT_MAX + 10);
    expect(clipToolOutput(long).length).toBe(ACP_TOOL_OUTPUT_MAX + 4);
    expect(clipToolOutput("breve")).toBe("breve");
  });

  test("espone le modalita' di permesso e i modelli", () => {
    expect(sessionModes().map((mode) => mode.id)).toEqual(["normal", "acceptEdits", "plan", "auto", "dontAsk", "bypassPermissions"]);
    expect(modelInfo({ model: "a/x", models: ["b/y"] })).toEqual({ currentModelId: "a/x", availableModels: [{ modelId: "a/x", name: "a/x" }, { modelId: "b/y", name: "b/y" }] });
    expect(modelInfo(null)).toBeNull();
  });
});
