import { connect, type Socket } from "node:net";
import type { LiveInstance } from "./live-registry.js";
import type { LiveResponse, LiveTurnEnd } from "./live-protocol.js";

export interface LiveConnection {
  readonly instance: LiveInstance;
  request(method: string, params?: Readonly<Record<string, unknown>>): Promise<unknown>;
  onTurnEnd(listener: (end: LiveTurnEnd) => void): void;
  readonly closed: boolean;
  close(): void;
}

export async function connectLive(instance: LiveInstance, timeoutMs = 5000): Promise<LiveConnection> {
  const socket: Socket = connect(instance.socket);
  socket.setEncoding("utf8");
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => { socket.destroy(); reject(new Error("timeout")); }, timeoutMs);
    socket.once("connect", () => { clearTimeout(timer); resolve(); });
    socket.once("error", error => { clearTimeout(timer); reject(error); });
  });
  let next = 1, pending = "", closed = false;
  const calls = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void }>();
  const listeners: ((end: LiveTurnEnd) => void)[] = [];
  const fail = (error: Error): void => {
    closed = true;
    for (const call of calls.values()) call.reject(error);
    calls.clear();
  };
  socket.on("error", error => fail(error));
  socket.on("close", () => fail(new Error("Talos instance closed")));
  socket.on("data", (chunk: string) => {
    pending += chunk;
    let index: number;
    while ((index = pending.indexOf("\n")) >= 0) {
      const line = pending.slice(0, index);
      pending = pending.slice(index + 1);
      if (!line.trim()) continue;
      let message: LiveResponse | LiveTurnEnd;
      try { message = JSON.parse(line) as LiveResponse | LiveTurnEnd; } catch { continue; }
      if ("event" in message) { for (const listener of listeners) listener(message); continue; }
      const call = calls.get(Number(message.id));
      if (!call) continue;
      calls.delete(Number(message.id));
      if (message.error) call.reject(new Error(message.error)); else call.resolve(message.result);
    }
  });
  const request = (method: string, params: Readonly<Record<string, unknown>> = {}): Promise<unknown> => {
    if (closed) return Promise.reject(new Error("Talos instance closed"));
    const id = next++;
    return new Promise((resolve, reject) => {
      calls.set(id, { resolve, reject });
      socket.write(JSON.stringify({ id, method, params }) + "\n");
    });
  };
  await request("hello", { token: instance.token });
  return {
    instance, request,
    onTurnEnd: listener => { listeners.push(listener); },
    get closed() { return closed; },
    close: () => { closed = true; socket.destroy(); },
  };
}
