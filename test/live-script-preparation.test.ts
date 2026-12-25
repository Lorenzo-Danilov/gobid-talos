import { test } from "node:test";
import assert from "node:assert/strict";
import type { AgentEvent } from "../src/core/types.js";
import { GenerationProgressTracker, type GenerationProgress } from "../src/tui/generation-progress.js";
import { getLanguage, setLanguage } from "../src/tui/i18n.js";
import { LIVE_FILE_HREF, preparationCard } from "../src/tui/preparation-card.js";
import { plainText, terminalWidth } from "../src/tui/terminal-text.js";

function writing(name: string, index = 0, tracker = new GenerationProgressTracker()) {
  tracker.observe({ type: "turn_start" } as AgentEvent);
  return (delta: string): GenerationProgress => tracker.observe({ type: "tool_delta", index, id: "c" + index, name, delta } as AgentEvent)!;
}

const card = (progress: GenerationProgress, columns = 90, view = {}): readonly string[] => preparationCard(progress, columns, view).map(row => plainText(row).trimEnd());

function inItalian(run: () => void): void {
  const language = getLanguage(); setLanguage("it");
  try { run(); } finally { setLanguage(language); }
}

test("a command appears word by word while it is being written", () => inItalian(() => {
  const write = writing("bash");
  assert.deepEqual(card(write('{"comm')), ["", " ◇  Prepara comando"]);
  assert.deepEqual(card(write('and":"npm run bui')), ["", " ◇  Prepara comando · 1 riga", " │  npm run"]);
  assert.deepEqual(card(write('ld\\nnpm test -- --all"')), ["", " ◇  Prepara comando · 2 righe", " │  npm run build", " │  npm test -- --all"]);
  assert.match(card(write(',"description":"Compila e prova"}'))[1]!, /Prepara comando {2}Compila e prova · 2 righe/);
}));

test("commands and programs passed through execute look the same", () => inItalian(() => {
  const command = writing("execute")('{"mode":"call","revision":"r","tool":"bash","args":{"command":"git status --short"}}');
  assert.deepEqual(card(command), ["", " ◇  Prepara comando · 1 riga", " │  git status --short"]);
  const program = writing("execute")('{"mode":"program","revision":"r","code":"const a = 1;\\nreturn a;"}');
  assert.deepEqual(card(program), ["", " ◇  Prepara programma · 2 righe", " │  const a = 1;", " │  return a;"]);
}));

test("nested data named command or code is not mistaken for the script", () => inItalian(() => {
  const progress = writing("execute")('{"mode":"program","code":"return 1;","data":{"command":"rm -rf dati","item":{"code":"altro"}}}');
  assert.deepEqual(card(progress), ["", " ◇  Prepara programma · 1 riga", " │  return 1;"]);
  assert.equal(writing("mcp__demo__run")('{"code":"x = 1"}').scripts, undefined);
}));

test("a long script shows its last rows and opens on request", () => inItalian(() => {
  const code = Array.from({ length: 30 }, (_, index) => `passo(${index});`).join("\\n");
  const progress = writing("run_program")(`{"code":"${code}"}`);
  const closed = preparationCard(progress, 90, { link: true });
  assert.deepEqual(closed.map(plainText).slice(1, 6), [" ◇  Prepara programma · 30 righe", " │  passo(26);", " │  passo(27);", " │  passo(28);", " │  passo(29);"]);
  assert.ok(closed.at(-1)!.includes(LIVE_FILE_HREF));
  assert.equal(card(progress, 90, { link: true, expanded: true, expandedLines: 20 }).filter(row => row.includes("passo(")).length, 20);
}));

test("a one-line command longer than the window wraps and keeps its end in sight", () => inItalian(() => {
  const command = Array.from({ length: 60 }, (_, index) => "parola" + index).join(" ");
  const progress = writing("bash")(`{"command":"${command}"}`);
  for (const columns of [12, 24, 50, 110]) {
    const rows = card(progress, columns);
    assert.ok(rows.every(row => terminalWidth(row) < columns), `${columns}: ${rows.join("|")}`);
    assert.ok(rows.length <= 6);
  }
  assert.match(card(progress, 50).at(-1)!, /parola59$/);
}));

test("secrets stay hidden while a command is still being typed", () => inItalian(() => {
  const secret = "sk-ant-api03-" + "Ab3dE5gH7j".repeat(6), write = writing("bash");
  let progress = write('{"command":"curl -H x-api-key:');
  for (const char of secret) {
    progress = write(char);
    assert.doesNotMatch(card(progress).join("\n"), /sk-ant|Ab3dE5/);
  }
  progress = write(' https://example.test"}');
  assert.doesNotMatch(card(progress, 40).join("").replace(/[\s│]/g, ""), /Ab3dE5gH7j/);
  assert.match(card(progress).join("\n"), /example\.test/);
}));

test("files written by a program take over the card and the program stays named", () => inItalian(() => {
  const write = writing("execute");
  write('{"mode":"program","code":"await tools.write_file({path:\'a.ts\',content:tools.$data.testo});",');
  const rows = card(write('"data":{"files":[{"path":"a.ts","content":"uno\\ndue\\n'));
  assert.ok(rows.some(row => /Prepara programma {2}await tools\.write_file/.test(row)), rows.join("\n"));
  assert.ok(rows.some(row => /Scrive {2}a\.ts · 2 righe/.test(row)), rows.join("\n"));
  assert.match(rows.at(-1)!, /due$/);
}));

test("the card disappears when the command starts", () => {
  const tracker = new GenerationProgressTracker(), write = writing("bash", 0, tracker);
  write('{"command":"ls"}');
  const started = tracker.observe({ type: "tool_call", call: { type: "tool_call", id: "c0", name: "bash", input: { command: "ls" } } })!;
  assert.deepEqual(preparationCard(started, 90), []);
});
