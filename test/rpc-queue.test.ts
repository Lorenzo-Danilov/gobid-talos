import { describe, expect, test } from "bun:test";
import { RpcTurnQueue, RPC_PROTOCOL } from "../src/rpc/server.js";

const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

describe("RpcTurnQueue", () => {
  test("serializza: il secondo job parte solo dopo il primo", async () => {
    const order: string[] = [];
    const queue = new RpcTurnQueue();
    let releaseFirst!: () => void;
    const firstGate = new Promise<void>((resolve) => { releaseFirst = resolve; });

    queue.push("a", async () => {
      order.push("a:start");
      await firstGate;
      order.push("a:end");
    });
    queue.push("b", async () => {
      order.push("b:start");
      order.push("b:end");
    });
    await tick();
    expect(order).toEqual(["a:start"]);
    expect(queue.runningId).toBe("a");
    expect(queue.depth).toBe(2);
    releaseFirst();
    await tick();
    await tick();
    expect(order).toEqual(["a:start", "a:end", "b:start", "b:end"]);
    expect(queue.runningId).toBeNull();
  });

  test("notifica la posizione in coda dei job in attesa", async () => {
    const queued: Array<{ id: string; position: number }> = [];
    const queue = new RpcTurnQueue((id, position) => queued.push({ id, position }));
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    queue.push("a", async () => { await gate; });
    queue.push("b", async () => {});
    queue.push("c", async () => {});
    await tick();
    expect(queued).toEqual([{ id: "b", position: 1 }, { id: "c", position: 2 }]);
    release();
    await tick();
  });

  test("abort senza target interrompe il turno in corso", async () => {
    const queue = new RpcTurnQueue();
    let sawAbort = false;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    queue.push("a", async (signal) => {
      signal.addEventListener("abort", () => { sawAbort = true; release(); });
      await gate;
    });
    await tick();
    expect(queue.abort()).toBe("a");
    await tick();
    expect(sawAbort).toBe(true);
  });

  test("abort con target rimuove un job in coda non ancora partito", async () => {
    const ran: string[] = [];
    const queue = new RpcTurnQueue();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    queue.push("a", async () => { await gate; });
    queue.push("b", async () => { ran.push("b"); });
    queue.push("c", async () => { ran.push("c"); });
    await tick();
    expect(queue.abort("b")).toBe("b");
    expect(queue.abort("manca")).toBeNull();
    release();
    await tick();
    await tick();
    expect(ran).toEqual(["c"]);
  });

  test("un job che lancia non blocca il drain dei successivi", async () => {
    const ran: string[] = [];
    const queue = new RpcTurnQueue();
    queue.push("a", async () => { throw new Error("boom"); });
    queue.push("b", async () => { ran.push("b"); });
    await tick();
    await tick();
    expect(ran).toEqual(["b"]);
  });
});

describe("RPC_PROTOCOL", () => {
  test("dichiara la superficie v13 con integrazioni, controllo degli strumenti, libreria, computer use, modalita' di permesso, usage, interfaccia estensioni, progresso, piano, storia, comandi, permessi, modello e single-flight", () => {
    expect(RPC_PROTOCOL.version).toBe(15);
    expect(RPC_PROTOCOL.singleFlight).toBe(true);
    for (const required of ["prompt", "bash", "abort", "ping", "capabilities", "sessions", "commands", "history", "rename", "plan", "configure", "permission", "model", "library", "integration", "tool_guard", "tool_guard_answer"]) {
      expect(RPC_PROTOCOL.requests).toContain(required);
    }
  });
});
