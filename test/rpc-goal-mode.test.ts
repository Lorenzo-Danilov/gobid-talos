import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { PassThrough } from "node:stream";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { bootstrap } from "../src/core/bootstrap.js";
import { GoalStore } from "../src/core/goals.js";
import { goalText, startRpc } from "../src/rpc/server.js";
import { commandSourcesFrom } from "../src/rpc/slash-commands.js";

type Line = { id: string | null; event: Record<string, unknown> };

async function rpcHarness(verdicts: string[]) {
  const cwd = mkdtempSync(join(tmpdir(), "talos-goal-rpc-"));
  const harness = await bootstrap({ cwd, env: { ...process.env, HOME: cwd, TALOS_CONFIG_DIR: join(cwd, "config"),
    TALOS_NO_GLOBAL_CONFIG: "1", TALOS_DEFAULT_TRUST: "deny", TALOS_MODELS_DEV: "0", TALOS_WORKSPACE_SESSIONS: "0", TALOS_CTX_LEARN: "0", TALOS_AUTO_TITLE: "0" } });
  const turns: string[] = [];
  const provider = { id: "fixture", models: [], complete: async (request: { system?: string; messages: { content: unknown }[] }) => {
    if (String(request.system ?? "").startsWith("Evaluate whether an explicitly authorized goal")) {
      const decision = verdicts.shift() ?? "completed";
      return { text: JSON.stringify({ decision, reason: `verdetto ${decision}` }), toolCalls: [], stopReason: "end" };
    }
    turns.push(JSON.stringify(request.messages.at(-1)?.content ?? "").slice(0, 400));
    return { text: `lavoro ${turns.length}`, toolCalls: [], stopReason: "end" };
  } };
  const input = new PassThrough();
  const lines: Line[] = [];
  const deps = { ...harness.deps(async () => true), provider } as ReturnType<typeof harness.deps>;
  startRpc(deps, { autoApprove: true, io: { input, write: (line) => lines.push(JSON.parse(line) as Line) }, commands: commandSourcesFrom(harness) });
  const send = async (id: string, text: string): Promise<Line[]> => {
    input.write(JSON.stringify({ id, type: "prompt", text }) + "\n");
    for (let i = 0; i < 400; i++) {
      const mine = lines.filter((line) => line.id === id);
      if (mine.some((line) => line.event["type"] === "done" || line.event["type"] === "error")) return mine;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    throw new Error("timeout");
  };
  const close = () => { input.end(); harness.dispose(); rmSync(cwd, { recursive: true, force: true }); };
  return { harness, turns, send, close };
}

test("/goal continua nello stesso prompt finche' la verifica dice raggiunto, con un solo done", async (t) => {
  const rpc = await rpcHarness(["continue", "continue", "completed"]);
  t.after(rpc.close);
  const events = await rpc.send("g1", "/goal il file risultato.txt contiene ok");
  assert.equal(rpc.turns.length, 3);
  assert.equal(events.filter((line) => line.event["type"] === "done").length, 1);
  assert.equal(events.at(-1)!.event["type"], "done");
  const outputs = events.filter((line) => line.event["type"] === "command_output").map((line) => String(line.event["text"]));
  assert.match(outputs[0]!, /Modalita' obiettivo attiva/);
  assert.equal(outputs.filter((text) => text.includes("Talos continua")).length, 3);
  const goal = new GoalStore(rpc.harness.config.sessionDir, rpc.harness.session.id).read();
  assert.equal(goal?.state, "completed");
  const status = await rpc.send("g2", "/goal status");
  assert.match(String(status.find((line) => line.event["type"] === "command_output")?.event["text"]), /Obiettivo raggiunto/);
  assert.equal(rpc.turns.length, 3);
});

test("senza obiettivo un prompt fa un solo turno; /goal pause e clear non avviano turni", async (t) => {
  const rpc = await rpcHarness([]);
  t.after(rpc.close);
  await rpc.send("p1", "ciao");
  assert.equal(rpc.turns.length, 1);
  await rpc.send("p2", "/goal pause");
  await rpc.send("p3", "/goal clear");
  assert.equal(rpc.turns.length, 1);
});

test("goalText descrive stato e comandi", () => {
  assert.match(goalText(undefined, "status"), /Nessun obiettivo/);
  assert.match(goalText({ id: "1", condition: "test verdi", createdAt: 0, maxRounds: 5, rounds: 2, state: "paused", reason: "fermato" }, "status"), /in pausa.*\n.*2 su 5 · fermato/s);
});
