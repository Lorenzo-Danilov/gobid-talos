import { test } from "node:test";
import assert from "node:assert/strict";
import { BottomInput } from "../src/tui/bottom-input.js";
import { FileContentStream, LIVE_FILE_LINES } from "../src/tui/file-content-stream.js";
import { fileLabel, fitPath } from "../src/tui/file-label.js";
import { GenerationProgressTracker, type GenerationProgress } from "../src/tui/generation-progress.js";
import { preparationCard } from "../src/tui/preparation-card.js";
import { PromptQueue } from "../src/tui/prompt-queue.js";
import { QueueScreen, queuePreview } from "../src/tui/queue-screen.js";
import { renderLinkButtons } from "../src/tui/link-button.js";
import { runtimeFailureCard } from "../src/tui/runtime-failure-card.js";
import { plainText, terminalWidth } from "../src/tui/terminal-text.js";

const TEMP = "/tmp/talos-1000/progetti-80d7/s-mxyrb5i5/scratchpad/gratis_front.py";
const numbered = (count: number): string => Array.from({ length: count }, (_, index) => `riga_${index + 1} = ${index + 1}`).join("\n");

function chat(columns = 90) {
  const input = new BottomInput({ promptText: () => "> ", footerLines: () => [], hint: () => "", completion: () => null, onSubmit: async () => {}, onQuit() {} });
  const p = input as unknown as { active: boolean; running: boolean; alternateScreen: boolean; buffer: string; queue: PromptQueue; paintedRows: readonly string[]; cols(): number; rows(): number; render(): void; paint(rows: readonly string[]): void; feed(text: string): void };
  p.active = true; p.alternateScreen = true; p.cols = () => columns; p.rows = () => 40; p.paint = rows => { p.paintedRows = rows; };
  const rows = (): string[] => { p.render(); return p.paintedRows.map(row => plainText(row).trimEnd()); };
  const click = (text: string): void => {
    const view = rows(), row = view.findIndex(line => line.includes(text));
    assert.ok(row >= 0, text + "\n" + view.join("\n"));
    p.feed(`\x1b[<0;${view[row]!.indexOf(text) + 2};${row + 1}M`);
  };
  return { input, p, rows, click, close: () => { p.running = false; input.setStatus(null); p.active = false; } };
}

test("temporary files are named by file only, project files stay relative and long paths keep the name", () => {
  assert.equal(fileLabel(TEMP, "/home/me/app"), "gratis_front.py");
  assert.equal(fileLabel("C:\\Users\\me\\AppData\\Local\\Temp\\x\\a.py", "/home/me/app"), "a.py");
  assert.equal(fileLabel("/tmp/app/src/a.ts", "/tmp/app"), "src/a.ts", "a project inside the temp folder is not temporary");
  assert.equal(fileLabel("src/a.ts", "/home/me/app"), "src/a.ts");
  assert.equal(fileLabel("/etc/hosts", "/home/me/app"), "/etc/hosts");
  assert.equal(fitPath("src/very/long/folder/name.ts", 18), "…/folder/name.ts");
  for (const width of [1, 5, 12, 40]) assert.ok(terminalWidth(fitPath("src/very/long/folder/name.ts", width)) <= width);
});

test("file content is decoded from arguments split at any point", () => {
  const source = 'a = "è"\n\tb = "\\n"\n😀\nfine';
  const escaped = JSON.stringify({ mode: "call", tool: "write_file", args: { path: "a.py", content: source } }).replace("è", "\\u00e8");
  for (const size of [1, 3, 7, escaped.length]) {
    const stream = new FileContentStream();
    for (let at = 0; at < escaped.length; at += size) stream.push(escaped.slice(at, at + size));
    assert.deepEqual(stream.files().get("a.py"), { lines: source.split("\n"), total: 4 });
  }
});

test("program data and edits belong to their own file and memory stays bounded", () => {
  const stream = new FileContentStream();
  stream.push(JSON.stringify({ code: "...", data: { files: [{ path: "a.ts", content: "uno" }, { content: "due", path: "b.ts" }], edit: { path: "c.ts", edits: [{ old_string: "VECCHIO", new_string: "nuovo" }] } } }));
  assert.deepEqual([...stream.files()].map(([path, live]) => [path, live.lines]), [["a.ts", ["uno"]], ["b.ts", ["due"]], ["c.ts", ["nuovo"]]]);
  const large = new FileContentStream();
  large.push(JSON.stringify({ path: "l.py", content: numbered(5000) }));
  assert.equal(large.files().get("l.py")!.total, 5000);
  assert.equal(large.files().get("l.py")!.lines.length, LIVE_FILE_LINES);
});

test("the card shows the lines while they are written, without secrets", () => {
  const tracker = new GenerationProgressTracker();
  const delta = (text: string) => tracker.observe({ type: "tool_delta", id: "w", name: "write_file", index: 0, delta: text }) as GenerationProgress;
  delta(`{"path":"${TEMP}","content":"`);
  const early = delta(JSON.stringify(numbered(6) + "\nmeta").slice(1, -1));
  const rows = preparationCard(early, 80).map(plainText);
  assert.deepEqual(rows, ["", " ◇  Scrive  gratis_front.py · 6 righe", " │  3  riga_3 = 3", " │  4  riga_4 = 4", " │  5  riga_5 = 5", " │  6  riga_6 = 6"]);
  const secret = "sk-ant-api03-" + "a1B2c3D4".repeat(6);
  assert.ok(!preparationCard(delta(`\\nkey = '${secret}'\\n`), 120).join("\n").includes(secret));
  for (const width of [12, 24, 50]) assert.ok(preparationCard(early, width).every(row => terminalWidth(plainText(row)) < width));
});

test("details open more of the file being written and close again", () => {
  const f = chat();
  try {
    const tracker = new GenerationProgressTracker();
    f.p.running = true;
    f.input.setGenerationProgress(tracker.observe({ type: "tool_delta", id: "w", name: "write_file", index: 0, delta: JSON.stringify({ path: TEMP, content: numbered(30) }) }) as GenerationProgress);
    assert.ok(!f.rows().some(row => /riga_20 /.test(row)));
    assert.ok(!f.rows().some(row => /scratchpad/.test(row)));
    f.click("▸ dettagli");
    assert.ok(f.rows().some(row => /riga_20 /.test(row)), f.rows().join("\n"));
    for (let index = 0; index < 5; index++) f.p.queue.add("messaggio in attesa " + index);
    assert.ok(f.rows().some(row => /Scrive {2}gratis_front\.py/.test(row)), "the file name stays visible above its lines\n" + f.rows().join("\n"));
    f.click("▾ chiudi");
    assert.ok(!f.rows().some(row => /riga_20 /.test(row)));
  } finally { f.close(); }
});

test("the queue lists messages in the order they will leave, each with its moment", () => {
  const queue = new PromptQueue();
  queue.add("dopo"); queue.add("durante", "during-turn");
  const rows = queuePreview(queue, 90).map(plainText);
  assert.match(rows[0]!, /Messaggi in coda · 2$/);
  assert.match(rows[1]!, /^ │ {2}1 {2}durante +al prossimo passo$/);
  assert.match(rows[2]!, /^ │ {2}2 {2}dopo +dopo la risposta$/);
  assert.match(plainText(queuePreview(queue, 90, undefined, true)[1]!), /1 {2}dopo/, "when idle the queue order counts");
  for (const width of [16, 24, 48, 80, 120]) assert.ok(queuePreview(queue, width).every(row => terminalWidth(row) < width));
  assert.equal(renderLinkButtons([...queuePreview(queue, 90)]).links.length, 3);
});

test("clicking a queued message edits it and the draft comes back", () => {
  const f = chat();
  try {
    f.p.running = true;
    f.p.queue.add("aggiorna il README");
    f.p.buffer = "bozza";
    f.click("aggiorna il README");
    assert.equal(f.p.buffer, "aggiorna il README");
    f.p.feed(" oggi\r");
    assert.equal(f.p.queue.items()[0]!.text, "aggiorna il README oggi");
    assert.equal(f.p.buffer, "bozza");
  } finally { f.close(); }
});

test("an empty queue explains how to use it instead of listing useless keys", () => {
  const text = new QueueScreen(new PromptQueue(), () => {}).render(90, 20).map(plainText).join("\n");
  assert.match(text, /La coda è vuota/);
  assert.doesNotMatch(text, /elimina|riordina/);
});

test("failure cards wrap between words", () => {
  const message = "Il provider ha chiuso il turno senza una risposta finale. Il task non e' stato dichiarato completato; riprova mantenendo questa sessione.";
  const words = new Set(message.split(" "));
  const body = runtimeFailureCard(message, 60).slice(1, 3).map(row => plainText(row).trim());
  assert.ok(body.every(row => row.split(" ").every(word => words.has(word) || word.endsWith("…"))), body.join("\n"));
});
