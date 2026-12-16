import { describe, expect, test } from "bun:test";
import { PassThrough } from "node:stream";
import * as readline from "node:readline";
import { startAcpServer } from "../src/acp/server.js";
import type { AcpTalosOpener } from "../src/acp/session.js";

type Json = Record<string, any>;

function fakeTalos(log: Json[]): AcpTalosOpener {
  return async (request, io) => {
    const emit = (id: string | null, event: Json) => io.write(JSON.stringify({ id, event }) + "\n");
    let running: string | null = null;
    let permMode = "normal";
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
          emit(req.id, { type: "model_state", state: { model: req.model ?? "anthropic/opus", effort: "", efforts: [], models: ["anthropic/opus", "openai/gpt"] } });
          emit(req.id, { type: "done" });
          return;
        case "commands":
          emit(req.id, { type: "commands", commands: [{ name: "compact", hint: "[istruzioni]", description: "Compatta", source: "builtin" }] });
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
        case "prompt":
          running = req.id;
          if (req.text === "lento") return;
          if (req.text.startsWith("tocca")) {
            emit(req.id, { type: "tool_call", call: { type: "tool_call", id: "call-1", name: "edit_file", input: { path: `${request.cwd}/a.ts` } } });
            emit(req.id, { type: "permission_request", requestId: "perm-1", action: "edit_file", detail: "a.ts" });
            return;
          }
          emit(req.id, { type: "reasoning", delta: "penso" });
          emit(req.id, { type: "text", delta: `eco: ${req.text}` });
          emit(req.id, { type: "turn_end", stopReason: "end" });
          emit(req.id, { type: "done" });
          running = null;
          return;
      }
    });
    return { sessionId: "sess-1", close: () => rl.close() };
  };
}

function harness(permissionChoice: string | null = "allow") {
  const input = new PassThrough();
  const received: Json[] = [];
  const log: Json[] = [];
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
          } else if (message.id !== undefined && !message.method) {
            waiting.get(message.id)?.(message);
          }
        }
      },
    },
    open: fakeTalos(log),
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
  return { call, notify, updates, received, log, server, input };
}

const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 5));

describe("server ACP", () => {
  test("initialize annuncia protocollo e capacita'", async () => {
    const h = harness();
    const reply = await h.call("initialize", { protocolVersion: 1, clientCapabilities: {} });
    expect(reply.result.protocolVersion).toBe(1);
    expect(reply.result.agentCapabilities.loadSession).toBe(false);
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
    expect(h.log[0]).toMatchObject({ type: "configure", permissions: "interactive" });
    await tick();
    expect(h.updates()).toContainEqual({ sessionUpdate: "available_commands_update", availableCommands: [{ name: "compact", description: "Compatta", input: { hint: "[istruzioni]" } }] });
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
    expect(ask.params.toolCall.toolCallId).toBe("call-1");
    expect(ask.params.options.map((o: Json) => o.kind)).toEqual(["allow_once", "allow_always", "reject_once"]);
    expect(h.log.find((r) => r.type === "permission")).toMatchObject({ requestId: "perm-1", allow: true, mode: "acceptEdits" });
    expect(h.updates()).toContainEqual(expect.objectContaining({ sessionUpdate: "tool_call", toolCallId: "call-1", kind: "edit", locations: [{ path: "/repo/a.ts" }] }));
    expect(h.updates()).toContainEqual(expect.objectContaining({ sessionUpdate: "tool_call_update", toolCallId: "call-1", status: "completed" }));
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

  test("metodi e sessioni sconosciuti restituiscono errori JSON-RPC", async () => {
    const h = harness();
    expect((await h.call("session/load", { sessionId: "x" })).error.code).toBe(-32601);
    expect((await h.call("session/prompt", { sessionId: "nessuna", prompt: [] })).error.code).toBe(-32602);
    expect((await h.call("session/new", {})).error.code).toBe(-32602);
  });
});
