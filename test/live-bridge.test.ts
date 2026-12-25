import { test } from "node:test";
import assert from "node:assert/strict";
import { liveBridgeRequest } from "../src/live/live-bridge.js";
import { LiveControlServer } from "../src/live/live-server.js";
import type { LiveHost } from "../src/live/live-protocol.js";

function terminal(panelOpen: boolean) {
  const keys: string[] = [], submitted: string[] = [];
  const host = {
    state: () => ({ cwd: "/p", title: "", model: "m", permissions: "normal", viewed: "main", waitingForUser: false, panelOpen,
      tabs: [{ id: "main", title: "Principale", kind: "main", running: false, activity: "", viewed: true }] }),
    screen: () => ["riga"],
    frame: () => ({ columns: 4, rows: 1, lines: ["\u001b[1mriga\u001b[0m"], background: "#000000", foreground: "#ffffff" }),
    keys: (sequence: string) => { keys.push(sequence); return { ok: true }; },
    submit: (_tab: string, text: string) => { submitted.push(text); return { ok: true }; },
    commands: () => [{ name: "help", description: "Aiuto" }],
    read: () => [], subscribe: () => () => {},
    runWorkflow: async (_tab: string, line: string) => ({ workflow: line }),
  } as unknown as LiveHost;
  const server = new LiveControlServer(host, { token: "t", settle: { quietMs: 1, firstChangeMs: 1, capMs: 5 } });
  const run = (text: string) => server.handle({ id: 1, method: "workflow_run", params: { tab: "main", text } });
  return { server, keys, submitted, run };
}

test("a client that only knows workflow_run reaches the allowed methods, on the tab it is in", async () => {
  assert.deepEqual(liveBridgeRequest(1, "live:side", "main", false), { id: 1, method: "side", params: { tab: "main" } });
  assert.deepEqual(liveBridgeRequest(1, 'live:view {"tab":"chat:a"}', "main", false), { id: 1, method: "view", params: { tab: "chat:a" } });
  assert.equal(liveBridgeRequest(1, "/workflow:prova", "main", false), undefined);
  const t = terminal(false);
  assert.deepEqual(await t.run("live:commands"), { commands: [{ name: "help", description: "Aiuto" }] });
  assert.deepEqual(await t.run("/workflow:prova"), { tab: "main", workflow: "/workflow:prova" });
  const panel = await t.run("live:panel") as { lines: { t: string; b?: number }[][]; panel_open: boolean; waiting: boolean };
  assert.equal(panel.lines[0]![0]!.t, "riga");
  assert.equal(panel.lines[0]![0]!.b, 1);
  assert.deepEqual([panel.panel_open, panel.waiting], [false, false]);
});

test("other methods and broken parameters are refused with a clear reason", async () => {
  const t = terminal(false);
  for (const method of ["send", "stop", "vault", "screen", "workflow_run", ""]) await assert.rejects(t.run(`live:${method} {}`), /not allowed/);
  await assert.rejects(t.run("live:side {rotto"), /not valid JSON/);
  await assert.rejects(t.run("live:side [1]"), /JSON object/);
});

test("bridged keys drive an open panel and never reach the composer", async () => {
  const closed = terminal(false);
  await assert.rejects(closed.run('live:keys {"keys":["/","enter"]}'), /open panel/);
  assert.deepEqual(closed.keys, []);
  const open = terminal(true);
  await open.run('live:keys {"keys":["down","enter"]}');
  assert.deepEqual(open.keys, ["\x1b[B\r"]);
  for (const first of ["enter", "Escape", "click@3,1"]) await assert.rejects(open.run(`live:keys {"keys":["${first}","/"]}`), /last one/);
  assert.equal(open.keys.length, 1);
});

test("permissions, sandbox and shell stay refused from outside", async () => {
  const t = terminal(false);
  for (const text of ["/permissions", "/sandbox off", "! ls", "> ls"]) {
    await assert.rejects(t.server.handle({ id: 1, method: "send", params: { tab: "main", text, wait: false } }), /input refused/);
  }
  assert.deepEqual(t.submitted, []);
});
