import { describe, expect, test } from "bun:test";
import { PassThrough } from "node:stream";
import * as readline from "node:readline";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startAcpServer, type AcpServerOptions } from "../src/acp/server.js";
import { AcpAuthRequiredError, type AcpTalosOpener } from "../src/acp/session.js";

type Json = Record<string, any>;

function fakeTalos(log: Json[], opened: Json[] = []): AcpTalosOpener {
  return async (request, io) => {
    opened.push(request);
    const emit = (id: string | null, event: Json) => io.write(JSON.stringify({ id, event }) + "\n");
    let running: string | null = null;
    let permMode = "normal";
    let model = "anthropic/opus";
    let effort = "";
    const answers: unknown[] = [];
    const rl = readline.createInterface({ input: io.input });
    rl.on("line", (raw) => {
      const req = JSON.parse(raw) as Json;
      log.push(req);
      switch (req.type) {
        case "configure":
          if (req.permMode) permMode = req.permMode;
          emit(req.id, { type: "configured", permissions: "interactive", toolDeltas: false, permMode, computerUse: "ask" });
          emit(req.id, { type: "done" });
          return;
        case "model":
          if (req.model) model = req.model;
          if (req.effort !== undefined) effort = req.effort;
          emit(req.id, { type: "model_state", state: { model, effort, efforts: model === "anthropic/opus" ? ["", "low", "high"] : [""], models: ["anthropic/opus", "openai/gpt"] } });
          emit(req.id, { type: "done" });
          return;
        case "commands":
          emit(req.id, { type: "commands", commands: [{ name: "compact", hint: "[istruzioni]", description: "Compatta", source: "builtin" }, { name: "review", hint: "", description: "Revisione", source: "skill" }] });
          emit(req.id, { type: "done" });
          return;
        case "history":
          emit(req.id, { type: "history", sessionId: "sess-1", name: null, truncated: false, entries: [
            { kind: "user", text: "<t3_code_instructions>x</t3_code_instructions>\n\n<user_request>\nciao\n</user_request>" },
            { kind: "tool_call", id: "c9", name: "read_file", input: { path: "/repo/a.ts" } },
            { kind: "tool_result", callId: "c9", output: "contenuto", isError: false },
            { kind: "assistant", text: "risposta" },
          ] });
          emit(req.id, { type: "done" });
          return;
        case "abort":
          if (running) emit(running, { type: "error", message: "interrotto", code: "RPC_ABORTED" });
          running = null;
          return;
        case "permission":
          if (running) {
            emit(running, { type: "tool_result", result: { callId: "call-1", output: req.allow ? "fatto" : "negato", isError: !req.allow } });
            emit(running, { type: "text", delta: "finito" });
            emit(running, { type: "turn_end", stopReason: "end" });
            emit(running, { type: "done" });
            running = null;
          }
          return;
        case "ui_response":
          if (running && req.requestId === "ui-1") {
            answers.push(req.value);
            emit(running, { type: "ui_request", requestId: "ui-2", kind: "input", title: "Nome del ramo?", placeholder: "es. feat/x" });
          } else if (running && req.requestId === "ui-2") {
            answers.push(req.value);
            emit(running, { type: "text", delta: `risposte: ${JSON.stringify(answers)}` });
            emit(running, { type: "turn_end", stopReason: "end" });
            emit(running, { type: "done" });
            running = null;
          }
          return;
        case "prompt":
          running = req.id;
          if (req.text === "lento") return;
          if (req.text === "lento-tool") {
            emit(req.id, { type: "tool_call", call: { type: "tool_call", id: "call-2", name: "read_file", input: { path: `${request.cwd}/b.ts` } } });
            return;
          }
          if (req.text === "domanda") {
            emit(req.id, { type: "ui_request", requestId: "ui-1", kind: "select", title: "Quale ramo?", items: ["main", "dev"] });
            return;
          }
          if (req.text === "stream") {
            const id = req.id;
            emit(id, { type: "tool_call", call: { type: "tool_call", id: "call-4", name: "bash", input: { command: "build" } } });
            emit(id, { type: "tool_output", callId: "call-4", chunk: "uno\n" });
            emit(id, { type: "tool_output", callId: "call-4", chunk: "due\n" });
            setTimeout(() => {
              emit(id, { type: "tool_output", callId: "call-4", chunk: "tre\n" });
              emit(id, { type: "tool_result", result: { callId: "call-4", output: "uno\ndue\ntre\n", isError: false } });
              emit(id, { type: "turn_end", stopReason: "end" });
              emit(id, { type: "done" });
              running = null;
            }, 250);
            return;
          }
          if (req.text === "modifica") {
            const file = `${request.cwd}/f.txt`;
            emit(req.id, { type: "tool_call", call: { type: "tool_call", id: "call-3", name: "edit_file", input: { path: "f.txt", old_string: "riga 5", new_string: "riga cinque" } } });
            writeFileSync(file, readFileSync(file, "utf8").replace("riga 5", "riga cinque"));
            emit(req.id, { type: "tool_result", result: { callId: "call-3", output: "ok", isError: false } });
            emit(req.id, { type: "turn_end", stopReason: "end" });
            emit(req.id, { type: "done" });
            running = null;
            return;
          }
          if (req.text === "quota") {
            emit(req.id, { type: "error", message: "Limite raggiunto.", quota: true, providerId: "chatgpt", resetAt: Date.parse("2026-12-26T09:00:00.000Z") });
            running = null;
            return;
          }
          if (req.text === "guasto") {
            emit(req.id, { type: "error", message: "rete assente", providerId: "chatgpt" });
            running = null;
            return;
          }
          if (req.text === "ricco") {
            emit(req.id, { type: "usage", persisted: true, record: { id: "u1", sessionId: "sess-1", model: "m", providerId: "p", at: 1, usage: { inputTokens: 100, outputTokens: 20, cacheReadTokens: 5, costUsd: 0.01 } } });
            emit(req.id, { type: "usage", persisted: true, record: { id: "u2", sessionId: "sess-1", model: "m", providerId: "p", at: 2, usage: { inputTokens: 50, outputTokens: 10, costUsd: 0.02 } } });
            emit(req.id, { type: "compacting", reason: "auto" });
            emit(req.id, { type: "compacted", tokensBefore: 10, tokensAfter: 5, reason: "summary", summary: "riassunto" });
            emit(req.id, { type: "compaction_end" });
            emit(req.id, { type: "ui_notify", level: "warn", message: "attenzione" });
            emit(req.id, { type: "renamed", sessionId: "sess-1", name: "Nome scelto" });
            emit(req.id, { type: "context_window", ledger: { tokens: 1234, window: 200000 } });
            emit(req.id, { type: "text", delta: "ok" });
            emit(req.id, { type: "turn_end", stopReason: "end" });
            emit(req.id, { type: "done" });
            emit(req.id, { type: "prompt_suggestion", sessionId: "sess-1", prompt: "prossimo passo" });
            running = null;
            return;
          }
          if (req.text.startsWith("tocca")) {
            emit(req.id, { type: "tool_call", call: { type: "tool_call", id: "call-1", name: "edit_file", input: { path: `${request.cwd}/a.ts`, old_string: "a", new_string: "b" } } });
            emit(req.id, { type: "permission_request", requestId: "perm-1", action: "edit_file", detail: "a.ts" });
            return;
          }
          emit(req.id, { type: "context_window", ledger: { tokens: 1234, window: 200000 } });
          emit(req.id, { type: "reasoning", delta: "penso" });
          emit(req.id, { type: "text", delta: `eco: ${req.text}` });
          emit(req.id, { type: "turn_end", stopReason: "end" });
          emit(req.id, { type: "done" });
          running = null;
          return;
      }
    });
    return { sessionId: request.sessionId ?? "sess-1", close: () => rl.close() };
  };
}

function harness(permissionChoice: string | null = "allow", extra: Partial<AcpServerOptions> = {}) {
  const input = new PassThrough();
  const received: Json[] = [];
  const log: Json[] = [];
  const opened: Json[] = [];
  const elicitReplies: Json[] = [];
  const waiting = new Map<number, (message: Json) => void>();
  let nextId = 0;
  const server = startAcpServer({
    io: {
      input,
      write: (line) => {
        for (const raw of line.split("\n").filter(Boolean)) {
          const message = JSON.parse(raw) as Json;
          received.push(message);
          if (message.method === "session/request_permission") {
            const outcome = permissionChoice ? { outcome: "selected", optionId: permissionChoice } : { outcome: "cancelled" };
            setTimeout(() => input.write(JSON.stringify({ jsonrpc: "2.0", id: message.id, result: { outcome } }) + "\n"), 0);
          } else if (message.method === "elicitation/create") {
            const reply = elicitReplies.shift() ?? { action: "cancel" };
            setTimeout(() => input.write(JSON.stringify({ jsonrpc: "2.0", id: message.id, result: reply }) + "\n"), 0);
          } else if (message.id !== undefined && !message.method) {
            waiting.get(message.id)?.(message);
          }
        }
      },
    },
    open: fakeTalos(log, opened),
    list: async (cwd) => [{ sessionId: "old-1", cwd, title: "vecchia", updatedAt: "2026-12-01T00:00:00.000Z" }],
    ...extra,
  });
  const call = (method: string, params: Json = {}): Promise<Json> => {
    nextId += 1;
    const id = nextId;
    return new Promise((resolve) => {
      waiting.set(id, resolve);
      input.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
    });
  };
  const notify = (method: string, params: Json) => input.write(JSON.stringify({ jsonrpc: "2.0", method, params }) + "\n");
  const updates = () => received.filter((m) => m.method === "session/update").map((m) => m.params.update);
  return { call, notify, updates, received, log, opened, server, input, elicitReplies };
}

const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 5));

describe("server ACP", () => {
  test("initialize annuncia protocollo e capacita'", async () => {
    const h = harness();
    const reply = await h.call("initialize", { protocolVersion: 1, clientCapabilities: {} });
    expect(reply.result.protocolVersion).toBe(1);
    expect(reply.result.agentCapabilities.loadSession).toBe(true);
    expect(reply.result.agentCapabilities.sessionCapabilities).toEqual({ list: {}, close: {}, resume: {}, additionalDirectories: {} });
    expect(reply.result.agentCapabilities.promptCapabilities.embeddedContext).toBe(true);
    expect(reply.result.authMethods).toEqual([]);
  });

  test("session/new apre Talos in modalita' interattiva con modi, modelli e comandi", async () => {
    const h = harness();
    const reply = await h.call("session/new", { cwd: "/repo", mcpServers: [] });
    expect(reply.result.sessionId).toBe("sess-1");
    expect(reply.result.modes.currentModeId).toBe("normal");
    expect(reply.result.modes.availableModes).toHaveLength(6);
    expect(reply.result.models.currentModelId).toBe("anthropic/opus");
    expect(h.log[0]).toMatchObject({ type: "configure", permMode: "normal" });
    await tick();
    expect(h.updates()).toContainEqual({ sessionUpdate: "available_commands_update", availableCommands: [{ name: "compact", description: "Compatta", input: { hint: "[istruzioni]" } }, { name: "$review", description: "Revisione" }] });
    expect(h.server.sessions()).toBe(1);
  });

  test("session/prompt trasmette pensiero e testo e chiude il turno", async () => {
    const h = harness();
    await h.call("session/new", { cwd: "/repo" });
    const reply = await h.call("session/prompt", { sessionId: "sess-1", prompt: [{ type: "text", text: "ciao" }] });
    expect(reply.result).toEqual({ stopReason: "end_turn" });
    expect(h.updates()).toContainEqual({ sessionUpdate: "agent_thought_chunk", content: { type: "text", text: "penso" } });
    expect(h.updates()).toContainEqual({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: "eco: ciao" } });
  });

  test("le richieste di permesso passano dal client e la risposta torna a Talos", async () => {
    const h = harness("allow_edits");
    await h.call("session/new", { cwd: "/repo" });
    const reply = await h.call("session/prompt", { sessionId: "sess-1", prompt: [{ type: "text", text: "tocca a.ts" }] });
    expect(reply.result.stopReason).toBe("end_turn");
    const ask = h.received.find((m) => m.method === "session/request_permission");
    expect(ask.params.toolCall).toMatchObject({ toolCallId: "call-1", kind: "edit", locations: [{ path: "/repo/a.ts" }] });
    expect(ask.params.options.map((o: Json) => o.kind)).toEqual(["allow_once", "allow_always", "reject_once"]);
    expect(h.log.find((r) => r.type === "permission")).toMatchObject({ requestId: "perm-1", allow: true, mode: "acceptEdits" });
    expect(h.updates()).toContainEqual(expect.objectContaining({ sessionUpdate: "tool_call", toolCallId: "call-1", kind: "edit", locations: [{ path: "/repo/a.ts" }], content: [{ type: "diff", path: "/repo/a.ts", oldText: "a", newText: "b" }] }));
    expect(h.updates()).toContainEqual(expect.objectContaining({ sessionUpdate: "tool_call_update", toolCallId: "call-1", status: "completed" }));
  });

  test("la quota esaurita arriva all'editor con un codice suo, gli altri errori no", async () => {
    const prompt = (text: string) => ({ sessionId: "sess-1", prompt: [{ type: "text", text }] });
    const data = { kind: "quota_exhausted", providerId: "chatgpt", resetAt: "2026-12-26T09:00:00.000Z" };
    const h = harness();
    await h.call("session/new", { cwd: "/repo" });
    expect((await h.call("session/prompt", prompt("quota"))).error).toEqual({ code: -32003, message: "Limite raggiunto.", data });
    expect((await h.call("session/prompt", prompt("guasto"))).error).toEqual({ code: -32603, message: "rete assente" });
    const next = harness();
    await next.call("initialize", { protocolVersion: 2, clientInfo: { name: "x", version: "1" }, capabilities: {} });
    await next.call("session/new", { cwd: "/repo" });
    await next.call("session/prompt", prompt("quota"));
    expect(next.updates()).toContainEqual({ sessionUpdate: "state_update", state: "idle", stopReason: "error", error: { code: -32003, message: "Limite raggiunto.", data } });
  });

  test("un permesso annullato viene negato", async () => {
    const h = harness(null);
    await h.call("session/new", { cwd: "/repo" });
    await h.call("session/prompt", { sessionId: "sess-1", prompt: [{ type: "text", text: "tocca" }] });
    expect(h.log.find((r) => r.type === "permission")).toMatchObject({ allow: false });
    expect(h.updates()).toContainEqual(expect.objectContaining({ sessionUpdate: "tool_call_update", status: "failed" }));
  });

  test("session/cancel interrompe il turno con stopReason cancelled", async () => {
    const h = harness();
    await h.call("session/new", { cwd: "/repo" });
    const pending = h.call("session/prompt", { sessionId: "sess-1", prompt: [{ type: "text", text: "lento" }] });
    await tick();
    h.notify("session/cancel", { sessionId: "sess-1" });
    expect((await pending).result).toEqual({ stopReason: "cancelled" });
  });

  test("set_mode e set_model arrivano a Talos", async () => {
    const h = harness();
    await h.call("session/new", { cwd: "/repo" });
    expect((await h.call("session/set_mode", { sessionId: "sess-1", modeId: "plan" })).result).toEqual({});
    expect(h.log.at(-1)).toMatchObject({ type: "configure", permMode: "plan" });
    expect((await h.call("session/set_model", { sessionId: "sess-1", modelId: "openai/gpt" })).result).toEqual({});
    expect(h.log.at(-1)).toMatchObject({ type: "model", model: "openai/gpt" });
    expect((await h.call("session/set_mode", { sessionId: "sess-1", modeId: "boh" })).error.code).toBe(-32602);
  });

  test("configOptions espone modello, modalita' ed effort e set_config_option li cambia", async () => {
    const h = harness();
    const created = await h.call("session/new", { cwd: "/repo" });
    const byId = (options: Json[]) => Object.fromEntries(options.map((option) => [option.id, option]));
    const initial = byId(created.result.configOptions);
    expect(initial.model).toMatchObject({ category: "model", type: "select", currentValue: "anthropic/opus" });
    expect(initial.mode).toMatchObject({ category: "mode", currentValue: "normal" });
    expect(initial.effort).toMatchObject({ category: "thought_level", currentValue: "" });
    expect(initial.effort.options.map((option: Json) => option.value)).toEqual(["", "low", "high"]);

    const effort = await h.call("session/set_config_option", { sessionId: "sess-1", configId: "effort", value: "high" });
    expect(h.log.at(-1)).toMatchObject({ type: "model", effort: "high" });
    expect(byId(effort.result.configOptions).effort.currentValue).toBe("high");

    const switched = await h.call("session/set_config_option", { sessionId: "sess-1", configId: "model", value: "openai/gpt" });
    expect(byId(switched.result.configOptions).model.currentValue).toBe("openai/gpt");
    expect(byId(switched.result.configOptions).effort).toBeUndefined();

    const mode = await h.call("session/set_config_option", { sessionId: "sess-1", configId: "mode", value: "plan" });
    expect(byId(mode.result.configOptions).mode.currentValue).toBe("plan");
    expect(initial.profile).toMatchObject({ category: "_profile", currentValue: "talos" });
    const dive = await h.call("session/set_config_option", { sessionId: "sess-1", configId: "profile", value: "dive" });
    expect(h.log.at(-1)).toMatchObject({ type: "configure", profile: "dive" });
    expect(byId(dive.result.configOptions).profile.currentValue).toBe("dive");
    expect((await h.call("session/set_config_option", { sessionId: "sess-1", configId: "profile", value: "boh" })).error).toBeDefined();
    expect((await h.call("session/set_config_option", { sessionId: "sess-1", configId: "boh", value: "x" })).error.code).toBe(-32602);
  });

  test("metodi e sessioni sconosciuti restituiscono errori JSON-RPC", async () => {
    const h = harness();
    expect((await h.call("session/fork", { sessionId: "x" })).error.code).toBe(-32601);
    expect((await h.call("session/load", { sessionId: "x" })).error.code).toBe(-32602);
    expect((await h.call("session/prompt", { sessionId: "nessuna", prompt: [] })).error.code).toBe(-32602);
    expect((await h.call("session/new", {})).error.code).toBe(-32602);
  });
});

describe("server ACP per T3", () => {
  test("i server MCP stdio e http e le cartelle aggiuntive arrivano a Talos", async () => {
    const h = harness();
    await h.call("session/new", { cwd: "/repo", additionalDirectories: ["/shared"], mcpServers: [
      { name: "t3-code", command: "/opt/t3", args: ["acp-mcp-bridge"], env: [{ name: "T3_ACP_MCP_ENDPOINT", value: "http://x" }] },
      { type: "http", name: "remoto", url: "http://y", headers: [{ name: "Authorization", value: "Bearer k" }] },
      { type: "http", name: "rotto", url: "file:///etc/passwd", headers: [] },
      { type: "acp", name: "ignoto", serverId: "x" },
    ] });
    expect(h.opened[0]).toEqual({ cwd: "/repo", mcpServers: {
      "t3-code": { command: "/opt/t3", args: ["acp-mcp-bridge"], env: { T3_ACP_MCP_ENDPOINT: "http://x" } },
      remoto: { type: "http", url: "http://y/", headers: { Authorization: "Bearer k" } },
    }, additionalDirectories: ["/shared"] });
  });

  test("il flusso di automazione di una sessione arriva a Talos anche quando si riapre", async () => {
    const h = harness(), _meta = { "gobidgroup.com/automationFlow": "schede-beni" };
    await h.call("session/new", { cwd: "/repo", mcpServers: [], _meta });
    await h.call("session/load", { sessionId: "sess-1", cwd: "/repo", mcpServers: [], _meta });
    expect(h.opened.map((request) => request.automationFlow)).toEqual(["schede-beni", "schede-beni"]);
    for (const name of ["", " ", 3, null]) {
      expect((await h.call("session/new", { cwd: "/repo", _meta: { "gobidgroup.com/automationFlow": name } })).error.code).toBe(-32602);
    }
    expect(h.opened).toHaveLength(2);
  });

  test("session/load riapre la sessione e riproduce la cronologia senza il wrapper di T3", async () => {
    const h = harness();
    const reply = await h.call("session/load", { sessionId: "sess-1", cwd: "/repo", mcpServers: [] });
    expect(h.opened[0].sessionId).toBe("sess-1");
    expect(reply.result.configOptions.length).toBeGreaterThan(0);
    const kinds = h.updates().map((u) => u.sessionUpdate);
    expect(kinds.slice(0, 4)).toEqual(["user_message_chunk", "tool_call", "tool_call_update", "agent_message_chunk"]);
    expect(h.updates()[0]).toEqual({ sessionUpdate: "user_message_chunk", messageId: "replay-1", content: { type: "text", text: "ciao" } });
  });

  test("session/list e session/close", async () => {
    const h = harness();
    expect((await h.call("session/list", { cwd: "/repo" })).result).toEqual({ sessions: [{ sessionId: "old-1", cwd: "/repo", title: "vecchia", updatedAt: "2026-12-01T00:00:00.000Z" }] });
    await h.call("session/new", { cwd: "/repo" });
    expect(h.server.sessions()).toBe(1);
    expect((await h.call("session/close", { sessionId: "sess-1" })).result).toEqual({});
    expect(h.server.sessions()).toBe(0);
  });

  test("il primo prompt annuncia titolo e uso del contesto", async () => {
    const h = harness();
    await h.call("session/new", { cwd: "/repo" });
    await h.call("session/prompt", { sessionId: "sess-1", prompt: [{ type: "text", text: "<t3_code_instructions>i</t3_code_instructions>\n\n<user_request>\nSistema il login\n</user_request>" }] });
    expect(h.updates()).toContainEqual({ sessionUpdate: "session_info_update", title: "Sistema il login" });
    expect(h.updates()).toContainEqual({ sessionUpdate: "usage_update", used: 1234, size: 200000 });
    await h.call("session/prompt", { sessionId: "sess-1", prompt: [{ type: "text", text: "altro" }] });
    expect(h.updates().filter((u) => u.sessionUpdate === "session_info_update" && u.title)).toHaveLength(1);
  });

  test("le immagini del prompt arrivano a Talos", async () => {
    const h = harness();
    expect((await h.call("initialize", { protocolVersion: 1 })).result.agentCapabilities.promptCapabilities.image).toBe(true);
    await h.call("session/new", { cwd: "/repo" });
    await h.call("session/prompt", { sessionId: "sess-1", prompt: [{ type: "text", text: "guarda" }, { type: "image", data: "aGk=", mimeType: "image/png" }] });
    expect(h.log.find((r) => r.type === "prompt")).toMatchObject({ text: "guarda", images: [{ data: "aGk=", mime: "image/png" }] });
  });

  test("una skill $ diventa il comando slash di Talos", async () => {
    const h = harness();
    await h.call("session/new", { cwd: "/repo" });
    await tick();
    await h.call("session/prompt", { sessionId: "sess-1", prompt: [{ type: "text", text: "$review il modulo auth" }] });
    expect(h.log.find((r) => r.type === "prompt").text).toBe("/review il modulo auth");
  });
});

describe("ACP v2 e autenticazione", () => {
  const login = [{ id: "talos-login", name: "Accedi", type: "terminal" as const, args: ["--login"] }];

  test("initialize v2 risponde con info, capacita' a oggetti e authMethods con methodId", async () => {
    const h = harness("allow", { authMethods: login });
    const reply = await h.call("initialize", { protocolVersion: 2, info: { name: "t3-code", version: "0" }, capabilities: {} });
    expect(reply.result.protocolVersion).toBe(2);
    expect(reply.result.info.name).toBe("gobidgroup-talos");
    expect(reply.result.agentCapabilities).toBeUndefined();
    expect(reply.result.capabilities.session).toEqual({ prompt: { image: {}, audio: {}, embeddedContext: {} }, mcp: { stdio: {}, http: {} }, additionalDirectories: {} });
    expect(reply.result.authMethods).toEqual([{ type: "terminal", methodId: "talos-login", name: "Accedi", args: ["--login"] }]);
  });

  test("initialize v1 espone authMethods con id", async () => {
    const h = harness("allow", { authMethods: login });
    expect((await h.call("initialize", { protocolVersion: 1 })).result.authMethods).toEqual([{ id: "talos-login", name: "Accedi", type: "terminal", args: ["--login"] }]);
    expect((await h.call("authenticate", { methodId: "talos-login" })).result).toEqual({});
    expect((await h.call("authenticate", { methodId: "altro" })).error.code).toBe(-32602);
  });

  test("senza credenziali session/new restituisce -32000", async () => {
    const h = harness("allow", { open: async () => { throw new AcpAuthRequiredError(); } });
    expect((await h.call("session/new", { cwd: "/repo" })).error.code).toBe(-32000);
  });

  test("v2: session/new usa configId e niente modes/models", async () => {
    const h = harness();
    await h.call("initialize", { protocolVersion: 2 });
    const reply = await h.call("session/new", { cwd: "/repo", mcpServers: [{ type: "stdio", name: "t3-code", command: "/t3", args: [], env: [] }] });
    expect(reply.result.modes).toBeUndefined();
    expect(reply.result.models).toBeUndefined();
    expect(reply.result.configOptions.map((o: Json) => o.configId)).toEqual(["model", "mode", "profile", "effort"]);
    expect(h.opened[0].mcpServers).toEqual({ "t3-code": { command: "/t3", args: [] } });
  });

  test("v2: un turno manda eco, running, aggiornamenti tradotti e idle", async () => {
    const h = harness("allow");
    await h.call("initialize", { protocolVersion: 2 });
    await h.call("session/new", { cwd: "/repo" });
    await tick();
    const reply = await h.call("session/prompt", { sessionId: "sess-1", prompt: [{ type: "text", text: "tocca" }] });
    expect(reply.result).toEqual({});
    const kinds = h.updates().map((u) => u.sessionUpdate).filter((k) => k !== "available_commands_update");
    expect(kinds[0]).toBe("user_message");
    expect(kinds[1]).toBe("state_update");
    expect(kinds).not.toContain("tool_call");
    expect(kinds).not.toContain("current_mode_update");
    expect(kinds.at(-1)).toBe("state_update");
    expect(h.updates().at(-1)).toEqual({ sessionUpdate: "state_update", state: "idle", stopReason: "end_turn" });
    const ask = h.received.find((m) => m.method === "session/request_permission");
    expect(ask.params.subject).toMatchObject({ type: "tool_call", toolCall: { toolCallId: "call-1", kind: "edit" } });
    expect(ask.params.toolCall).toBeUndefined();
    const chunk = h.updates().find((u) => u.sessionUpdate === "agent_message_chunk");
    expect(typeof chunk.messageId).toBe("string");
    const commands = h.updates().find((u) => u.sessionUpdate === "available_commands_update");
    expect(commands.availableCommands[0].input).toEqual({ type: "text", hint: "[istruzioni]" });
  });

  test("v2: cancel chiude il turno con idle cancelled", async () => {
    const h = harness();
    await h.call("initialize", { protocolVersion: 2 });
    await h.call("session/new", { cwd: "/repo" });
    const pending = h.call("session/prompt", { sessionId: "sess-1", prompt: [{ type: "text", text: "lento" }] });
    await tick();
    h.notify("session/cancel", { sessionId: "sess-1" });
    expect((await pending).result).toEqual({});
    expect(h.updates().at(-1)).toEqual({ sessionUpdate: "state_update", state: "idle", stopReason: "cancelled" });
  });

  test("v2: session/close durante un turno lo annulla e poi risponde", async () => {
    const h = harness();
    await h.call("initialize", { protocolVersion: 2 });
    await h.call("session/new", { cwd: "/repo" });
    void h.call("session/prompt", { sessionId: "sess-1", prompt: [{ type: "text", text: "lento" }] });
    await tick();
    expect((await h.call("session/close", { sessionId: "sess-1" })).result).toEqual({});
    expect(h.updates()).toContainEqual({ sessionUpdate: "state_update", state: "idle", stopReason: "cancelled" });
    expect(h.server.sessions()).toBe(0);
  });

  test("v2: session/resume con replayFrom riproduce la cronologia marcata come replay", async () => {
    const h = harness();
    await h.call("initialize", { protocolVersion: 2 });
    const reply = await h.call("session/resume", { sessionId: "sess-1", cwd: "/repo", replayFrom: { type: "start" } });
    expect(reply.result.sessionId).toBeUndefined();
    expect(reply.result.configOptions[0].configId).toBe("model");
    const replayed = h.received.filter((m) => m.method === "session/update" && m.params._meta?.isReplay);
    expect(replayed.map((m) => m.params.update.sessionUpdate)).toEqual(["user_message", "tool_call_update", "tool_call_update", "agent_message"]);
    expect(replayed[0].params.update.content).toEqual([{ type: "text", text: "ciao" }]);
  });

  test("v2: session/resume senza replayFrom non riproduce nulla", async () => {
    const h = harness();
    await h.call("initialize", { protocolVersion: 2 });
    await h.call("session/resume", { sessionId: "sess-1", cwd: "/repo" });
    expect(h.received.some((m) => m.params?._meta?.isReplay)).toBe(false);
    expect(h.log.some((r) => r.type === "history")).toBe(false);
  });
});

describe("ACP: fork, eliminazione, utilizzo e stati", () => {
  test("v2: idle porta l'utilizzo della turn, usage_update il costo, compattazione e avvisi arrivano come update dedicati", async () => {
    const h = harness();
    await h.call("initialize", { protocolVersion: 2 });
    await h.call("session/new", { cwd: "/repo" });
    await h.call("session/prompt", { sessionId: "sess-1", prompt: [{ type: "text", text: "ricco" }] });
    const updates = h.updates();
    expect(updates).toContainEqual({ sessionUpdate: "state_update", state: "idle", stopReason: "end_turn", usage: { totalTokens: 185, inputTokens: 150, outputTokens: 30, cachedReadTokens: 5 } });
    expect(updates).toContainEqual({ sessionUpdate: "usage_update", used: 1234, size: 200000, cost: { amount: 0.03, currency: "USD" } });
    expect(updates).toContainEqual({ sessionUpdate: "compaction_update", compactionId: "sess-1-c1", status: "in_progress" });
    expect(updates).toContainEqual({ sessionUpdate: "compaction_update", compactionId: "sess-1-c1", status: "completed", summary: [{ type: "text", text: "riassunto" }] });
    expect(updates.filter((u) => u.sessionUpdate === "compaction_update")).toHaveLength(2);
    expect(updates).toContainEqual({ sessionUpdate: "notice", severity: "warning", title: "attenzione" });
  });

  test("v2: la richiesta di permesso passa per requires_action e torna running", async () => {
    const h = harness("allow");
    await h.call("initialize", { protocolVersion: 2 });
    await h.call("session/new", { cwd: "/repo" });
    await h.call("session/prompt", { sessionId: "sess-1", prompt: [{ type: "text", text: "tocca" }] });
    const states = h.updates().filter((u) => u.sessionUpdate === "state_update").map((u) => u.state);
    expect(states).toEqual(["running", "requires_action", "running", "idle"]);
  });

  test("v1: gli stati v2 non vengono inviati e i tool annullati risultano falliti", async () => {
    const h = harness();
    await h.call("initialize", { protocolVersion: 1 });
    await h.call("session/new", { cwd: "/repo" });
    const prompt = h.call("session/prompt", { sessionId: "sess-1", prompt: [{ type: "text", text: "lento-tool" }] });
    await tick();
    h.notify("session/cancel", { sessionId: "sess-1" });
    expect((await prompt).result).toEqual({ stopReason: "cancelled" });
    expect(h.updates().some((u) => u.sessionUpdate === "state_update")).toBe(false);
    expect(h.updates()).toContainEqual({ sessionUpdate: "tool_call_update", toolCallId: "call-2", status: "failed" });
  });

  test("v2: l'annullamento chiude i tool aperti come cancelled prima dell'idle", async () => {
    const h = harness();
    await h.call("initialize", { protocolVersion: 2 });
    await h.call("session/new", { cwd: "/repo" });
    const prompt = h.call("session/prompt", { sessionId: "sess-1", prompt: [{ type: "text", text: "lento-tool" }] });
    await tick();
    h.notify("session/cancel", { sessionId: "sess-1" });
    await prompt;
    const kinds = h.updates().map((u) => `${u.sessionUpdate}:${u.status ?? u.state ?? ""}`);
    expect(kinds.indexOf("tool_call_update:cancelled")).toBeGreaterThan(-1);
    expect(kinds.indexOf("tool_call_update:cancelled")).toBeLessThan(kinds.indexOf("state_update:idle"));
  });

  test("session/fork crea una nuova sessione copiata e la apre", async () => {
    const forks: string[][] = [];
    const h = harness("allow", { fork: async (cwd, id) => { forks.push([cwd, id]); return "sess-2"; } });
    const init = await h.call("initialize", { protocolVersion: 2 });
    expect(init.result.capabilities.session.fork).toEqual({});
    expect(init.result.capabilities.session.delete).toBeUndefined();
    await h.call("session/new", { cwd: "/repo" });
    const reply = await h.call("session/fork", { sessionId: "sess-1", cwd: "/altro", mcpServers: [] });
    expect(forks).toEqual([["/repo", "sess-1"]]);
    expect(reply.result.sessionId).toBe("sess-2");
    expect(reply.result.configOptions[0].configId).toBe("model");
    expect(h.opened[1]).toEqual(expect.objectContaining({ cwd: "/altro", sessionId: "sess-2" }));
  });

  test("session/delete chiude la sessione aperta e la archivia nella sua cartella", async () => {
    const removed: string[][] = [];
    const h = harness("allow", { remove: async (cwd, id) => { removed.push([cwd, id]); } });
    const init = await h.call("initialize", { protocolVersion: 2 });
    expect(init.result.capabilities.session.delete).toEqual({});
    await h.call("session/list", { cwd: "/progetto" });
    expect((await h.call("session/delete", { sessionId: "old-1" })).result).toEqual({});
    await h.call("session/new", { cwd: "/repo" });
    expect((await h.call("session/delete", { sessionId: "sess-1" })).result).toEqual({});
    expect(removed).toEqual([["/progetto", "old-1"], ["/repo", "sess-1"]]);
    expect(h.server.sessions()).toBe(0);
    expect((await h.call("session/delete", { sessionId: "mai-vista" })).error.code).toBe(-32602);
  });

  test("senza fork e remove i metodi non sono disponibili", async () => {
    const h = harness();
    await h.call("initialize", { protocolVersion: 2 });
    expect((await h.call("session/fork", { sessionId: "sess-1", cwd: "/repo" })).error.code).toBe(-32601);
    expect((await h.call("session/delete", { sessionId: "sess-1" })).error.code).toBe(-32601);
  });
});

describe("ACP: audio, documenti, diff veri e suggerimenti", () => {
  const project = () => {
    const dir = mkdtempSync(join(tmpdir(), "talos-acp-diff-"));
    writeFileSync(join(dir, "f.txt"), Array.from({ length: 12 }, (_, i) => `riga ${i + 1}\n`).join(""));
    return dir;
  };

  test("audio e risorse binarie arrivano a Talos come allegati, le immagini restano immagini", async () => {
    const h = harness();
    const init = await h.call("initialize", { protocolVersion: 2 });
    expect(init.result.capabilities.session.prompt.audio).toEqual({});
    await h.call("session/new", { cwd: "/repo" });
    await h.call("session/prompt", { sessionId: "sess-1", prompt: [
      { type: "text", text: "trascrivi" },
      { type: "audio", data: "UklGRg==", mimeType: "audio/x-wav" },
      { type: "resource", resource: { uri: "file:///docs/spec.pdf", blob: "JVBERi0=", mimeType: "application/pdf" } },
      { type: "resource", resource: { uri: "file:///img/a.png", blob: "iVBORw==", mimeType: "image/png" } },
    ] });
    const sent = h.log.find((r) => r.type === "prompt");
    expect(sent.text).toBe("trascrivi");
    expect(sent.attachments).toEqual([
      { type: "audio", data: "UklGRg==", mediaType: "audio/wav" },
      { type: "document", data: "JVBERi0=", mediaType: "application/pdf", filename: "spec.pdf" },
    ]);
    expect(sent.images).toEqual([{ data: "iVBORw==", mime: "image/png" }]);
  });

  test("v1 dichiara l'audio", async () => {
    const h = harness();
    expect((await h.call("initialize", { protocolVersion: 1 })).result.agentCapabilities.promptCapabilities.audio).toBe(true);
  });

  test("v2: edit_file produce changes + patch git con le righe vere, in anteprima e a cose fatte", async () => {
    const cwd = project();
    const h = harness();
    await h.call("initialize", { protocolVersion: 2 });
    await h.call("session/new", { cwd });
    await h.call("session/prompt", { sessionId: "sess-1", prompt: [{ type: "text", text: "modifica" }] });
    const calls = h.updates().filter((u) => u.toolCallId === "call-3");
    const expected = { type: "diff", changes: [{ operation: "modify", path: join(cwd, "f.txt") }], patch: { format: "git_patch", text: "@@ -2,7 +2,7 @@\n riga 2\n riga 3\n riga 4\n-riga 5\n+riga cinque\n riga 6\n riga 7\n riga 8\n" } };
    expect(calls[0].content).toEqual([expected]);
    expect(calls.at(-1).status).toBe("completed");
    expect(calls.at(-1).content[0]).toEqual(expected);
    expect(calls.at(-1).content[1]).toEqual({ type: "content", content: { type: "text", text: "ok" } });
  });

  test("v1: lo stesso edit manda il file intero prima e dopo, senza campi v2", async () => {
    const cwd = project();
    const original = readFileSync(join(cwd, "f.txt"), "utf8");
    const h = harness();
    await h.call("initialize", { protocolVersion: 1 });
    await h.call("session/new", { cwd });
    await h.call("session/prompt", { sessionId: "sess-1", prompt: [{ type: "text", text: "modifica" }] });
    const done = h.updates().filter((u) => u.toolCallId === "call-3").at(-1);
    expect(done.content[0]).toEqual({ type: "diff", path: join(cwd, "f.txt"), oldText: original, newText: original.replace("riga 5", "riga cinque") });
  });

  test("suggerimenti solo se il client li chiede; rename e updatedAt aggiornano le info della sessione", async () => {
    const off = harness();
    await off.call("initialize", { protocolVersion: 2 });
    await off.call("session/new", { cwd: "/repo" });
    await off.call("session/prompt", { sessionId: "sess-1", prompt: [{ type: "text", text: "ricco" }] });
    await tick();
    expect(off.updates().some((u) => u.sessionUpdate === "prompt_suggestions_update")).toBe(false);

    const on = harness();
    await on.call("initialize", { protocolVersion: 2, capabilities: { session: { promptSuggestions: {} } } });
    await on.call("session/new", { cwd: "/repo" });
    await on.call("session/prompt", { sessionId: "sess-1", prompt: [{ type: "text", text: "ricco" }] });
    await tick();
    const updates = on.updates();
    expect(updates).toContainEqual({ sessionUpdate: "prompt_suggestions_update", suggestions: [{ prompt: [{ type: "text", text: "prossimo passo" }] }] });
    expect(updates).toContainEqual(expect.objectContaining({ sessionUpdate: "session_info_update", title: "Nome scelto" }));
    const touched = updates.filter((u) => u.sessionUpdate === "session_info_update" && !u.title);
    expect(touched.length).toBe(1);
    expect(Number.isNaN(Date.parse(touched[0].updatedAt))).toBe(false);
    const order = updates.map((u) => u.sessionUpdate === "state_update" ? `state:${u.state}` : u.sessionUpdate);
    expect(order.lastIndexOf("session_info_update")).toBeLessThan(order.indexOf("state:idle"));
  });
});

describe("ACP: domande come moduli e output dei tool in tempo reale", () => {
  test("select e input di Talos diventano moduli elicitation/create e le risposte tornano a Talos", async () => {
    const h = harness();
    h.elicitReplies.push({ action: "accept", content: { answer: "1" } }, { action: "accept", content: { answer: "feat/acp" } });
    await h.call("initialize", { protocolVersion: 2, capabilities: {}, clientCapabilities: { elicitation: { form: {} } } });
    await h.call("session/new", { cwd: "/repo" });
    await h.call("session/prompt", { sessionId: "sess-1", prompt: [{ type: "text", text: "domanda" }] });
    const forms = h.received.filter((m) => m.method === "elicitation/create").map((m) => m.params);
    expect(forms[0]).toEqual({ sessionId: "sess-1", mode: "form", message: "Quale ramo?", requestedSchema: { type: "object", required: ["answer"], properties: { answer: { type: "string", title: "Quale ramo?", oneOf: [{ const: "0", title: "main" }, { const: "1", title: "dev" }] } } } });
    expect(forms[1].requestedSchema.properties.answer.description).toBe("es. feat/x");
    expect(h.log.filter((r) => r.type === "ui_response").map((r) => r.value)).toEqual([1, "feat/acp"]);
    const states = h.updates().filter((u) => u.sessionUpdate === "state_update").map((u) => u.state);
    expect(states).toEqual(["running", "requires_action", "running", "requires_action", "running", "idle"]);
  });

  test("un modulo rifiutato risponde null a Talos", async () => {
    const h = harness();
    h.elicitReplies.push({ action: "decline" }, { action: "cancel" });
    await h.call("initialize", { protocolVersion: 2, clientCapabilities: { elicitation: { form: {} } } });
    await h.call("session/new", { cwd: "/repo" });
    await h.call("session/prompt", { sessionId: "sess-1", prompt: [{ type: "text", text: "domanda" }] });
    expect(h.log.filter((r) => r.type === "ui_response").map((r) => r.value)).toEqual([null, null]);
  });

  test("senza capacita' form non parte nessun modulo", async () => {
    const h = harness();
    await h.call("initialize", { protocolVersion: 2, clientCapabilities: { elicitation: { url: {} } } });
    await h.call("session/new", { cwd: "/repo" });
    await h.call("session/prompt", { sessionId: "sess-1", prompt: [{ type: "text", text: "domanda" }] });
    expect(h.received.some((m) => m.method === "elicitation/create")).toBe(false);
    expect(h.log.filter((r) => r.type === "ui_response").map((r) => r.value)).toEqual([null, null]);
  });

  test("v2: l'output di bash arriva a pezzi raggruppati prima del risultato", async () => {
    const h = harness();
    await h.call("initialize", { protocolVersion: 2 });
    await h.call("session/new", { cwd: "/repo" });
    await h.call("session/prompt", { sessionId: "sess-1", prompt: [{ type: "text", text: "stream" }] });
    const updates = h.updates().filter((u) => u.toolCallId === "call-4");
    const chunks = updates.filter((u) => u.sessionUpdate === "tool_call_content_chunk");
    expect(chunks.map((u) => u.content.content.text)).toEqual(["uno\ndue\n", "tre\n"]);
    expect(chunks[0]).toEqual({ sessionUpdate: "tool_call_content_chunk", toolCallId: "call-4", content: { type: "content", content: { type: "text", text: "uno\ndue\n" } } });
    expect(updates.at(-1).status).toBe("completed");
    expect(updates.indexOf(chunks.at(-1))).toBeLessThan(updates.length - 1);
  });

  test("v1: l'output in corso arriva come tool_call_update con la coda", async () => {
    const h = harness();
    await h.call("initialize", { protocolVersion: 1 });
    await h.call("session/new", { cwd: "/repo" });
    await h.call("session/prompt", { sessionId: "sess-1", prompt: [{ type: "text", text: "stream" }] });
    const running = h.updates().filter((u) => u.sessionUpdate === "tool_call_update" && u.toolCallId === "call-4" && u.status === "in_progress");
    expect(running.map((u) => u.content[0].content.text)).toEqual(["uno\ndue\n", "uno\ndue\ntre\n"]);
    expect(h.updates().some((u) => u.sessionUpdate === "tool_call_content_chunk")).toBe(false);
  });
});
