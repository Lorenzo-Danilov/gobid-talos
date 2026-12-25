import { test } from "node:test";
import assert from "node:assert/strict";
import type { Harness } from "../src/core/bootstrap.js";
import { runtimeEvents } from "../src/core/runtime-events.js";
import type { AgentEvent, EventSink, SpawnKingdom } from "../src/core/types.js";
import { AgentSessions } from "../src/tui/agent-sessions.js";
import { chatTeamSpawner } from "../src/tui/chat-team.js";
import { ParallelChatHost } from "../src/tui/parallel-chat-host.js";

const tick = () => new Promise(resolve => setImmediate(resolve));
const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

async function until(ready: () => boolean): Promise<void> {
  for (let tries = 0; tries < 200 && !ready(); tries++) await pause(5);
  assert.ok(ready());
}

function fakeHarness(id: string): Harness {
  return {
    session: { id, name: null, nodeChain: () => [] }, config: { cwd: "/p", model: "anthropic/claude", sessionDir: "/sessions", permMode: "normal" },
    env: {}, fsRoots: [], projectTrusted: true, setModel() {}, deps: (confirm: unknown) => ({ confirm }), dispose() {},
  } as unknown as Harness;
}

interface Turn { readonly input: unknown; readonly sink: EventSink; readonly deps: Record<string, unknown>; finish(): void }

async function secondaryChat(id: string) {
  const sessions = new AgentSessions(), turns: Turn[] = [], team: AgentEvent[] = [];
  const main = fakeHarness("main-" + id);
  const host = new ParallelChatHost({
    main: () => main, sessions: () => sessions, activeId: () => "main", mainState: () => ({ running: false, preview: "" }),
    confirm: async () => true, refresh: () => {}, listSaved: () => [], onTeamEvent: event => { team.push(event); },
    factory: async () => fakeHarness(id),
    runTurn: (deps, input, sink, signal) => new Promise<void>(resolve => {
      turns.push({ input, sink, deps: deps as unknown as Record<string, unknown>, finish: resolve });
      signal.addEventListener("abort", () => resolve());
    }),
  });
  const chat = await host.create();
  return { sessions, turns, team, host, chat };
}

test("a secondary chat can engage collaborators: its turns carry the spawner team_engage and agent need", async () => {
  const { host, chat, turns } = await secondaryChat("team-spawn");
  host.chats.send(chat.id, "dividi il lavoro");
  const spawn = turns[0]!.deps["spawnKingdom"] as SpawnKingdom;
  assert.equal(typeof spawn, "function");
  assert.equal(spawn.supportsStarted, true);
  host.dispose();
});

test("the spawner runs the team on the chat's own harness; background agents outlive the turn and end with the chat", async () => {
  const harness = fakeHarness("team-life"), turn = new AbortController(), life = new AbortController();
  const runs: Parameters<NonNullable<Parameters<typeof chatTeamSpawner>[0]["run"]>>[0][] = [];
  const spawn = chatTeamSpawner({ harness, turn: turn.signal, life: life.signal, sink: () => {}, confirm: async () => true, run: async input => { runs.push(input); return "ok"; } });
  const specs = [{ slug: "uno", goal: "prova" }] as never;
  assert.equal(await spawn(specs, { detach: true, notify: true }), "ok");
  await spawn(specs, { detach: true });
  await spawn(specs, { kingdomId: "kw-1", resumeSessions: { uno: "s1" } });
  assert.equal(runs[0]!.harness, harness);
  assert.equal(runs[0]!.notify, true);
  assert.equal(runs[2]!.resume, true);
  assert.equal(runs[2]!.detach, undefined);
  turn.abort();
  assert.equal(runs[0]!.signal.aborted, false);
  assert.equal(runs[1]!.signal.aborted, true);
  life.abort();
  assert.equal(runs[0]!.signal.aborted, true);
});

test("an idle secondary chat wakes when its work reports back, a busy one waits for its turn to end", async () => {
  const { host, chat, turns } = await secondaryChat("team-wake");
  host.chats.send(chat.id, "avvia i collaboratori");
  runtimeEvents.publish("team-wake", "team_message", { from: "uno", teamId: "kw", seq: 1 });
  await pause(30);
  assert.equal(turns.length, 1);
  turns[0]!.finish();
  await until(() => turns.length === 2);
  assert.equal(turns[1]!.input, "");
  assert.equal(turns[1]!.deps["runtimeEventOnly"], true);
  assert.equal(typeof turns[1]!.deps["spawnKingdom"], "function");
  assert.equal(host.chats.get(chat.id)!.title, "avvia i collaboratori");
  runtimeEvents.drain("team-wake");
  turns[1]!.finish(); await tick();
  host.close(chat.id);
  runtimeEvents.publish("team-wake", "team_message", { from: "uno", teamId: "kw", seq: 2 });
  await pause(30);
  assert.equal(turns.length, 2);
  runtimeEvents.drain("team-wake");
});

test("a collaborator asking permission after the turn does not leave the chat working forever", async () => {
  const { host, chat, turns } = await secondaryChat("team-permission");
  host.chats.send(chat.id, "avvia");
  const confirm = turns[0]!.deps["confirm"] as (action: string, detail: string) => Promise<boolean>;
  turns[0]!.finish(); await tick();
  assert.equal(await confirm("bash", "ls"), true);
  assert.equal(host.chats.get(chat.id)!.state, "idle");
  assert.equal(host.chats.busy(chat.id), false);
  host.dispose();
});

test("team events reach the review and the chat's own conversation", async () => {
  const { host, chat, turns, team, sessions } = await secondaryChat("team-events");
  host.chats.send(chat.id, "avvia");
  turns[0]!.sink({ type: "kingdom", phase: "notice", text: "due collaboratori" });
  assert.equal(team.length, 1);
  const shown = [...sessions.conversations.from(chat.id, 0)].map(item => item.event);
  assert.ok(shown.some(event => event.type === "kingdom" && event.phase === "notice"));
  host.dispose();
});
