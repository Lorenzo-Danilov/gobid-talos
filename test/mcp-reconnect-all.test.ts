import { test } from "node:test";
import assert from "node:assert/strict";
import { reconnectFailedServers } from "../src/tui/mcp-auth-menu.js";
import type { McpRuntime } from "../src/mcp/runtime.js";

const fakeRuntime = (servers: Record<string, { enabled?: boolean; connected: boolean; works: boolean; auth?: boolean }>) => {
  const connected = new Set(Object.entries(servers).filter(([, s]) => s.connected).map(([n]) => n));
  const errors = new Map<string, string>(), authRequired = new Map<string, string>();
  const reconnects: string[] = [];
  const runtime = {
    errors, authRequired,
    configurations: () => Object.fromEntries(Object.entries(servers).map(([n, s]) => [n, { command: "x", ...(s.enabled === false ? { enabled: false } : {}) }])),
    connected: (name: string) => connected.has(name),
    available: (name: string) => connected.has(name),
    reconnect: async (name: string) => {
      reconnects.push(name);
      const s = servers[name]!;
      if (s.works) connected.add(name);
      else if (s.auth) authRequired.set(name, "Bearer");
      else errors.set(name, "connessione rifiutata");
    },
  } as unknown as McpRuntime;
  return { runtime, reconnects };
};

test("riconnette solo i server attivi non collegati e riporta chi resta in errore", async () => {
  const { runtime, reconnects } = fakeRuntime({
    ok: { connected: true, works: true },
    rotto: { connected: false, works: true },
    giu: { connected: false, works: false },
    login: { connected: false, works: false, auth: true },
    spento: { enabled: false, connected: false, works: true },
  });
  const result = await reconnectFailedServers([runtime], new AbortController().signal);
  assert.deepEqual(reconnects, ["rotto", "giu", "login"]);
  assert.deepEqual(result.reconnected, ["rotto"]);
  assert.deepEqual(result.failed.map(f => f.name), ["giu", "login"]);
  assert.match(result.failed[0]!.error, /rifiutata/);
  assert.match(result.failed[1]!.error, /accesso richiesto|sign-in required/);
});

test("un'interruzione ferma la riconnessione", async () => {
  const { runtime, reconnects } = fakeRuntime({ a: { connected: false, works: true } });
  const controller = new AbortController(); controller.abort();
  await reconnectFailedServers([runtime], controller.signal);
  assert.deepEqual(reconnects, []);
});
