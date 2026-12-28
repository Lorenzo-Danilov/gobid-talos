import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { defaultSessionDir, projectStateDir } from "../src/core/env-paths.js";
import { rememberProjectFolder } from "../src/core/project-folders.js";
import { Session } from "../src/core/session.js";
import { runEnterpriseOperation } from "../src/enterprise/catalog.js";
import type { GraphPage } from "../src/enterprise/memory-graph.js";
import { MemoryStore } from "../src/gobidgroup/memory-store.js";

test("the project map holds everything recall can find, with each file only once", async t => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "talos-mappa-"))), folder = join(root, "progetto");
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const env: NodeJS.ProcessEnv = { HOME: root, TALOS_CONFIG_DIR: join(root, ".talos") }, sessions = defaultSessionDir(folder, env), project = basename(projectStateDir(folder, env));
  mkdirSync(folder);
  mkdirSync(sessions, { recursive: true });
  rememberProjectFolder({ cwd: folder, sessionDir: sessions }, env);
  const chat = (text: string): string => { const session = Session.create(sessions); session.append({ role: "user", content: [{ type: "text", text }] }); return session.id; };
  const changed = (file: string) => ({ type: "code.symbol.changed", domain: "code", subject: file + "#uno", summary: "added uno", payload: { file } });
  const closed = (room: string) => ({ type: "room.closed", domain: "rooms", subject: room, summary: "Richiesta " + room, body: "INDICE\n1 = x\n\nOUTPUT: Fatto " + room, payload: { room: { title: "Richiesta " + room } } });
  const first = chat("Prima chat"), second = chat("Seconda chat"), one = MemoryStore.open(sessions, first), two = MemoryStore.open(sessions, second);
  for (const event of [changed("src/uno.ts"), changed("src/uno.ts"), closed("R1"), changed("src/due.ts")]) one.append(event);
  one.append({ type: "plan.castle.set", domain: "plan", subject: "lavoro", summary: "Il lavoro", body: "T01: Scrivere la mappa [pending]" });
  one.append({ type: "note.added", domain: "notes", subject: "lavoro/T01", summary: "Una nota" });
  for (const event of [changed("src/uno.ts"), closed("R1")]) two.append(event);
  await runEnterpriseOperation(env, { operation: "memory.save", project, name: "regola", description: "Come si fa", type: "project", body: "Vedi uno.ts e [[altra]]." });

  const map = async (fields = {}) => await runEnterpriseOperation(env, { operation: "memory.map", project, ...fields }) as GraphPage, all = await map();
  const of = (kind: string) => all.nodes.filter(node => node.kind === kind), linked = (from: string) => all.edges.filter(edge => edge.from === from).map(({ to }) => to).toSorted();
  assert.deepEqual(["memory", "chat", "room", "task", "note", "file"].map(kind => of(kind).length), [1, 2, 2, 1, 1, 2]);
  assert.deepEqual(linked("file:src/uno.ts"), [`room:${first}:R1`, `room:${second}:R1`].toSorted());
  assert.deepEqual(linked("file:src/due.ts"), ["chat:" + first]);
  assert.match(of("file").find(({ label }) => label === "src/uno.ts")!.text, /registrate: 3/);
  assert.deepEqual([of("task")[0]!.label, of("room")[0]!.text], ["Scrivere la mappa", "Fatto R1"]);
  assert.ok(linked("memory:regola").includes("file:src/uno.ts"));
  assert.ok(all.edges.some(({ from, to }) => from.startsWith("note:") && to.startsWith("task:")));

  const page = await map({ limit: 4 });
  assert.deepEqual([page.nodes.length, page.next, page.total], [4, 4, 9]);
  two.append(changed("src/tre.ts"));
  assert.equal((await map()).total, 10);
});
