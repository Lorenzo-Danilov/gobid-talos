import { test } from "node:test";
import assert from "node:assert/strict";
import { BottomInput } from "../src/tui/bottom-input.js";
import { ReviewStore } from "../src/tui/review-store.js";

function terminal() {
  const review = new ReviewStore();
  review.sessions.openChat("chat:a", "Analisi RAM");
  const main: string[] = [], chat: string[] = [];
  const input = new BottomInput({ promptText: () => "> ", footerLines: () => [], hint: () => "", completion: () => null, review,
    onSessionSubmit: (_session, text) => { chat.push(text); return { ok: true }; },
    onSubmit: async line => { main.push(line); }, onQuit() {} });
  const p = input as unknown as { active: boolean; cols(): number; rows(): number; paint(rows: readonly string[]): void; paintedRows: readonly string[]; buffer: string };
  p.active = true; p.cols = () => 100; p.rows = () => 30; p.paint = rows => { p.paintedRows = rows; };
  return { input, main, chat, p };
}

test("external input is typed into the chosen tab like the user would, keeping the user's draft", async () => {
  const { input, main, chat, p } = terminal();
  p.buffer = "bozza dell'utente";
  assert.deepEqual(input.externalInput("analizza la RAM", "chat:a"), { ok: true });
  assert.equal(input.viewedSession, "chat:a");
  assert.deepEqual(chat, ["analizza la RAM"]);
  assert.equal(p.buffer, "");
  assert.deepEqual(input.externalInput("ciao", "main"), { ok: true });
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(input.viewedSession, "main");
  assert.deepEqual(main, ["ciao"]);
  assert.equal(p.buffer, "bozza dell'utente");
  assert.ok(input.screenText().some(row => row.includes("bozza dell'utente")));
});

test("external input and keys are refused for permissions, questions and secrets", () => {
  const { input, main } = terminal();
  input.reserveOverlay(true);
  input.setOverlay(["Consenti: bash"]);
  assert.equal(input.waitingForUser, true);
  assert.equal(input.externalInput("ciao", "main").ok, false);
  assert.equal(input.externalKeys("\r").ok, false);
  input.setOverlay(null);
  assert.equal(input.waitingForUser, false);
  void input.promptInput("API key", { secret: true });
  assert.equal(input.waitingForUser, true);
  assert.equal(input.externalKeys("a").ok, false);
  assert.deepEqual(main, []);
});

test("ordinary panels like /model stay drivable from outside and Escape reaches the panel that owns the keyboard", async () => {
  const { stdin } = await import("node:process");
  const { input, main, p } = terminal();
  input.reserveOverlay(false);
  input.setOverlay(["/model", "> claude-opus"]);
  assert.equal(input.waitingForUser, false);
  assert.equal(input.panelOpen, true);
  assert.match(String((input.externalInput("ciao", "main") as { error?: string }).error), /panel is open/);
  const received: string[] = [];
  const listener = (data: Buffer | string) => received.push(String(data));
  stdin.on("data", listener);
  (p as unknown as { paused: boolean }).paused = true;
  try { assert.deepEqual(input.externalKeys("\x1b"), { ok: true }); }
  finally { stdin.off("data", listener); }
  assert.deepEqual(received, ["\x1b"]);
  void input.promptInput("Nome della sessione");
  assert.equal(input.waitingForUser, false, "a plain panel input is not a question for the user");
  assert.deepEqual(main, []);
});
