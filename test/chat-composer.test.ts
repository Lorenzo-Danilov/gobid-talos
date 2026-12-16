import { test } from "node:test";
import assert from "node:assert/strict";
import { BottomInput } from "../src/tui/bottom-input.js";
import { ReviewStore } from "../src/tui/review-store.js";
import { plainText } from "../src/tui/terminal-text.js";

function view(composerPadding: boolean) {
  const review = new ReviewStore();
  review.sessions.openChat("chat:a", "Ricerca incongruenze");
  const sent: string[] = [];
  const inboxes: string[] = [];
  const input = new BottomInput({ promptText: () => "> ", footerLines: () => [], hint: () => "", completion: () => null, review,
    placeholder: () => "Chiedi a Talos", composerPadding: () => composerPadding, composerStyle: text => "\x1b[48;5;236m" + text + "\x1b[0m",
    belowInputLines: () => ["  modello · contesto principale"],
    sessionBelowInput: session => [`  modello · contesto ${session.actor}`],
    sessionFooter: () => ["  Context~ n/a"],
    bindSessionInbox: session => { inboxes.push(session.id); return { ok: false, error: "collaboratore non piu' attivo" }; },
    onSessionSubmit: (_session, text) => { sent.push(text); return { ok: true }; },
    onSubmit: async () => {}, onQuit() {} });
  const p = input as unknown as { active: boolean; paintedRows: readonly string[]; cols(): number; rows(): number; paint(rows: readonly string[]): void };
  p.active = true; p.cols = () => 100; p.rows = () => 30; p.paint = rows => { p.paintedRows = rows; };
  const bottom = (): string[] => {
    input.refresh();
    const rows = p.paintedRows.map(row => plainText(row));
    const prompt = rows.findIndex(row => row.includes("> "));
    return rows.slice(prompt - 1).map(row => row.trimEnd()).filter((row, index, all) => index < all.length - 1 || row);
  };
  return { input, review, sent, inboxes, bottom };
}

test("a parallel chat shows the same composer as the main chat: padding, placeholder and the shared footer, no worker rows", () => {
  const { input, bottom } = view(true);
  const main = bottom();
  assert.ok(input.viewAgent("chat:a"));
  const chat = bottom();
  assert.deepEqual(chat.map(row => row.replace("Ricerca incongruenze", "principale")), main);
  assert.ok(!chat.some(row => /Context~|Cumulative usage|Consumo cumulativo|Ricerca incongruenze ·/.test(row)), chat.join("\n"));
});

test("sending in a parallel chat never goes through the worker inbox nor leaves a worker notice", () => {
  const { input, review, sent, inboxes } = view(false);
  assert.ok(input.viewAgent("chat:a"));
  const p = input as unknown as { buffer: string; cursor: number; submit(immediate?: boolean): void };
  p.buffer = "trova i duplicati"; p.cursor = p.buffer.length;
  p.submit();
  assert.deepEqual(inboxes, []);
  assert.deepEqual(sent, ["trova i duplicati"]);
  assert.equal(review.sessions.get("chat:a")?.notice ?? "", "");
});

test("a running parallel chat shows the main status row above the composer, not the worker title and token rows", () => {
  const { input, review } = view(true);
  const screen = (): string[] => { input.refresh(); return (input as unknown as { paintedRows: readonly string[] }).paintedRows.map(row => plainText(row).trimEnd()); };
  const startedAt = Date.now() - 5000;
  const generation = { tokens: 3184, estimated: false, active: true, activity: "Sta scrivendo" };
  const p = input as unknown as { startedAt: number; statusLabel: string | null; generationProgress: typeof generation; running: boolean };
  p.startedAt = startedAt; p.statusLabel = "Sta scrivendo"; p.generationProgress = generation; p.running = true;
  const statusRow = (rows: readonly string[]) => rows.find(row => /3[,.]184/.test(row));
  const main = statusRow(screen());
  p.startedAt = 0; p.statusLabel = null; p.running = false;
  const get = review.sessions.get.bind(review.sessions);
  review.sessions.get = (id: string, now?: number) => {
    const session = get(id, now);
    return session && id === "chat:a" ? { ...session, running: true, startedAt, activity: "Sta scrivendo", generation } : session;
  };
  assert.ok(input.viewAgent("chat:a"));
  const rows = screen();
  const chat = statusRow(rows);
  assert.ok(main && chat, rows.join("\n"));
  assert.equal(chat!.slice(chat!.indexOf("(")), main!.slice(main!.indexOf("(")));
  assert.ok(!rows.some(row => /Ricerca incongruenze ·|token output$/.test(row.trim())), rows.join("\n"));
});
