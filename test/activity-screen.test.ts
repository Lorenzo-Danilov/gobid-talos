import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_UI } from "../src/core/config.js";
import { GobidGroupPlanStore } from "../src/gobidgroup/plan-store.js";
import { GobidGroupRuntime } from "../src/gobidgroup/runtime.js";
import { ActivityScreen, type ActivityGroup, type ActivityLinks } from "../src/tui/activity-screen.js";
import { activityChecklist, taskFacts } from "../src/tui/activity-facts.js";
import { BottomInput } from "../src/tui/bottom-input.js";
import { makeTheme } from "../src/tui/branding.js";
import { getLanguage, setLanguage } from "../src/tui/i18n.js";
import { storedPlanReader } from "../src/tui/stored-plan.js";
import { beginChapter, settleChapter, type Chapters } from "../src/tui/task-chapters.js";
import { plainText, terminalWidth } from "../src/tui/terminal-text.js";
import { GOBIDGROUP_DARK } from "../src/tui/theme.js";

const theme = makeTheme(DEFAULT_UI, GOBIDGROUP_DARK);
const old: ActivityGroup = { slug: "old", title: "Lista vecchia", tasks: [{ id: "T01", title: "Cosa già fatta", status: "completed", evidence: ["tutto provato"] }] };
const shop: ActivityGroup = { slug: "shop", title: "Nuovo negozio", tasks: [
  { id: "T01", title: "Scegliere la struttura", status: "completed", tokens: 8200, evidence: ["Struttura scelta: home e catalogo"] },
  { id: "T02", title: "Costruire il catalogo", status: "running", evidence: ["tool=write_file; target=src/catalogo.ts; result=scritto: src/catalogo.ts", "tool=bash; target=npm test; result=ok"] },
  { id: "T03", title: "Collegare il pagamento", status: "suspended", evidence: ["Serve la chiave del pagamento"] },
  { id: "T04", title: "Provare sul telefono", status: "pending" },
  { id: "T05", title: "Pubblicare", status: "pending" },
] };

function open(groups: readonly ActivityGroup[] = [old, shop], columns = 130, links: ActivityLinks = {}, selected?: string, rows = 36) {
  const screen = new ActivityScreen(() => groups, () => theme, selected, links);
  const raw = (): readonly string[] => screen.render(columns, rows);
  const view = (): string => raw().map(row => plainText(row).trimEnd()).join("\n");
  const press = (...names: string[]): "close" | void => { let last: "close" | void; for (const name of names) { last = screen.key(name.length === 1 ? name : "", { name }); raw(); } return last; };
  const click = (pattern: RegExp): void => {
    const lines = raw().map(plainText), y = lines.findIndex(line => pattern.test(line)); assert.ok(y >= 0, `no row matches ${pattern}\n${lines.join("\n")}`);
    const before = lines[y]!.slice(0, pattern.exec(lines[y]!)!.index); screen.pointer(terminalWidth(before) + 2, y + 1, true);
  };
  view();
  return { screen, raw, view, press, click };
}

function inItalian(run: () => void): void {
  const language = getLanguage(); setLanguage("it");
  try { run(); } finally { setLanguage(language); }
}

test("the screen opens on what Talos is doing now, with open lists first", () => inItalian(() => {
  const { view } = open();
  assert.match(view(), /2 di 6 concluse/);
  assert.match(view(), /◐ Adesso {2}Costruire il catalogo/);
  assert.match(view(), /Tutte 6 .* Da finire 4 .* Concluse 2 .* Da guardare 1/);
  assert.ok(view().indexOf("Nuovo negozio") < view().indexOf("Lista vecchia"));
  assert.match(view(), /▸ Lista vecchia .*✓ 1\/1/);
  assert.doesNotMatch(view(), /Cosa già fatta|tool=|T0\d|null|undefined/);
  assert.match(view(), /◐ In corso {2}2 di 5/);
  assert.match(view(), /Cosa ha eseguito\n.*\S/); assert.match(view(), /src\/catalogo\.ts/);
}));

test("the selection follows the running task until the user moves", () => inItalian(() => {
  let groups: readonly ActivityGroup[] = [shop];
  const screen = new ActivityScreen(() => groups, () => theme), view = () => screen.render(130, 36).map(plainText).join("\n");
  assert.match(view(), /In corso {2}2 di 5/);
  const advance = (done: string, next: string): void => { groups = [{ ...shop, tasks: shop.tasks.map(task => task.id === done ? { ...task, status: "completed" } : task.id === next ? { ...task, status: "running" } : task) }]; };
  advance("T02", "T04");
  assert.match(view(), /In corso {2}4 di 5/);
  screen.key("", { name: "up" });
  assert.match(view(), /Sospesa {2}3 di 5/);
  advance("T04", "T05");
  assert.match(view(), /Sospesa {2}3 di 5/, "the choice of the user stays");
}));

test("a task left half way is shown as paused when Talos is not working", () => inItalian(() => {
  let working = true;
  const { view } = open(undefined, 130, { working: () => working });
  assert.match(view(), /Adesso {2}Costruire il catalogo/); assert.doesNotMatch(view(), /In pausa/);
  working = false;
  assert.match(view(), /In pausa {2}Costruire il catalogo/); assert.match(view(), /◐ In pausa {2}2 di 5/); assert.match(view(), /Scrivi «continua»/);
  assert.doesNotMatch(view(), /Adesso|In corso/);
}));

test("the bar fills only with finished tasks", () => {
  const bar = /[━╍─]{10}/.exec(open([shop], 90).view())![0];
  assert.equal(bar.replace(/[^━]/g, "").length, 2);
});

test("each state explains itself in the details", () => inItalian(() => {
  const { view, press } = open();
  press("down"); assert.match(view(), /Perché è ferma/); assert.match(view(), /Serve la chiave del pagamento/);
  press("down"); assert.match(view(), /Quando comincia/); assert.match(view(), /Dopo «Costruire il catalogo»/);
  press("up", "up", "up"); assert.match(view(), /Risultato/); assert.match(view(), /Struttura scelta: home e catalogo/); assert.match(view(), /8\.200 token/);
  press("left"); assert.match(view(), /5 attività/); assert.match(view(), /File coinvolti/);
}));

test("filters and search narrow the lists and Esc brings everything back before closing", () => inItalian(() => {
  const { view, press } = open();
  press("3"); assert.match(view(), /Cosa già fatta/); assert.doesNotMatch(view(), /Pubblicare/);
  press("tab"); assert.match(view(), /Collegare il pagamento/); assert.doesNotMatch(view(), /Lista vecchia/);
  assert.equal(press("escape"), undefined); assert.match(view(), /Pubblicare/);
  press("/", ..."telefono");
  assert.match(view(), /Cerca {2}telefono▏ {2}1 trovata/); assert.match(view(), /Provare sul telefono/); assert.doesNotMatch(view(), /Pubblicare/);
  press("return"); press("escape"); assert.match(view(), /Pubblicare/);
  press("/", ..."zzz"); assert.match(view(), /Nessuna attività contiene questo testo/);
  press("escape"); assert.equal(press("escape"), "close");
}));

test("on a narrow window the reason of a stop is in the list and Enter opens the details", () => inItalian(() => {
  const { view, press } = open(undefined, 64);
  assert.match(view(), /Serve la chiave del pagamento/); assert.doesNotMatch(view(), /Perché è ferma/);
  press("down", "return"); assert.match(view(), /Attività › Nuovo negozio/); assert.match(view(), /Perché è ferma/);
  press("right"); assert.match(view(), /Da fare {2}4 di 5/);
  assert.equal(press("escape"), undefined); assert.match(view(), /Tutte 6/); assert.equal(press("escape"), "close");
}));

test("mouse: filters, lists and tasks answer to a click", () => inItalian(() => {
  const { view, click } = open();
  click(/Concluse 2/); assert.doesNotMatch(view(), /Pubblicare/);
  click(/Tutte 6/); click(/Lista vecchia/); assert.match(view(), /▾ Lista vecchia/); assert.match(view(), /Cosa già fatta/);
  click(/○ Pubblicare/); assert.match(view(), /Da fare {2}5 di 5/);
  click(/○ Pubblicare/); assert.match(view(), /Attività › Nuovo negozio/);
}));

test("every row fits and long titles stay readable at any size", () => inItalian(() => {
  const long: ActivityGroup = { slug: "long", title: "Titolo molto lungo della lista ".repeat(4), tasks: Array.from({ length: 30 }, (_, index) => ({ id: "T" + index, title: `Attività ${index} con 中文 e un titolo lunghissimo `.repeat(3), status: index === 20 ? "running" : "pending" })) };
  for (const columns of [20, 34, 50, 80, 100, 132, 200]) for (const rows of [8, 14, 40]) {
    const { raw, press, view } = open([long, shop], columns, { chapters: () => [], jump: () => true, copy: async () => true, clear: () => true }, undefined, rows);
    for (const step of ["down", "end", "home", "return", "right", "return", "pagedown", "escape", "tab", "/"]) {
      press(step);
      const painted = raw();
      assert.ok(painted.length <= rows, `${columns}x${rows} ${step}`);
      for (const row of painted) assert.ok(terminalWidth(row) <= columns, `${columns}x${rows} ${step}: ${plainText(row)}`);
    }
    assert.ok(view().length > 0);
  }
  assert.match(open([long], 100, {}, undefined, 20).view(), /Attività 20/, "the running task is in sight");
}));

test("times come from the chat and the button goes back to that point", () => inItalian(() => {
  const now = Date.now(), jumps: string[] = [];
  let chapters: Chapters = beginChapter([], { group: "shop", id: "T01", title: "Scegliere la struttura" }, 1, now - 200_000);
  chapters = settleChapter(chapters, { group: "shop", id: "T01", title: "" }, "completed", 5, now - 77_000);
  chapters = beginChapter(chapters, { group: "shop", id: "T02", title: "Costruire il catalogo" }, 6, now - 65_000);
  const { view, press, click } = open(undefined, 130, { chapters: () => chapters, jump: (group, task) => { jumps.push(`${group}/${task}`); return true; } });
  assert.match(view(), /Scegliere la struttura .*2m 3s/); assert.match(view(), /Costruire il catalogo .*1m 5s/); assert.match(view(), /3m 8s di lavoro/);
  press("v"); click(/Vai al punto nella chat/); assert.deepEqual(jumps, ["shop/T02", "shop/T02"]);
  press("end"); assert.doesNotMatch(view(), /Vai al punto/); press("v"); assert.equal(jumps.length, 2);
  const renamed: ActivityGroup = { ...shop, tasks: shop.tasks.map(task => ({ ...task, title: "Altro " + task.id })) };
  assert.doesNotMatch(open([renamed], 130, { chapters: () => chapters }).view(), /2m 3s/, "a replaced list does not inherit the times");
}));

test("copy gives a checklist and reports what happened", async () => {
  const language = getLanguage(); setLanguage("it");
  try {
    const copied: string[] = [], { view, press } = open(undefined, 130, { copy: async text => { copied.push(text); return copied.length === 1; } });
    press("c"); await new Promise(resolve => setImmediate(resolve)); assert.match(view(), /Lista copiata negli appunti/);
    assert.match(copied[0]!, /^## Nuovo negozio \(1\/5\)\n\n- \[x\] Scegliere la struttura\n {2}Struttura scelta: home e catalogo\n- \[ \] Costruire il catalogo \(in corso\)/);
    press("c"); await new Promise(resolve => setImmediate(resolve)); assert.match(view(), /Appunti non disponibili/);
  } finally { setLanguage(language); }
});

test("clearing asks first, and says why when Talos is working", () => inItalian(() => {
  let cleared = 0, allowed = false;
  const { view, press } = open(undefined, 130, { clear: () => { if (allowed) cleared++; return allowed; } });
  press("delete"); assert.match(view(), /Svuotare tutte le liste\?/); press("escape"); assert.doesNotMatch(view(), /Svuotare/);
  press("delete", "x"); press("return"); assert.equal(cleared, 0);
  press("escape"); press("delete", "return"); assert.match(view(), /Talos sta lavorando/);
  allowed = true; press("delete", "return"); assert.equal(cleared, 1); assert.match(view(), /Liste svuotate/);
}));

test("without lists the screen explains how they are made", () => inItalian(() => {
  const { view, press } = open([], 90);
  assert.match(view(), /Ancora nessuna attività/); assert.match(view(), /quando il lavoro ha più passi/); assert.doesNotMatch(view(), /Tutto concluso|NaN|Tutte 0/);
  press("down", "return", "tab", "v", "c", "delete", "left"); assert.equal(press("escape"), "close");
}));

test("what happened is told in words, without scratch files or secrets", () => inItalian(() => {
  const secret = "sk-ant-api03-" + "Ab3dE5gH7j".repeat(6);
  const facts = taskFacts({ id: "T01", title: "x", status: "completed", files: ["README.md"], evidence: ["tool=write_file; target=/tmp/prova/appunti.txt; result=ok", "tool=edit_file; target=src/a.ts; result=ok", "tool=edit_file; target=src/a.ts; result=ok",
    "tool=bash_output; target=shell4; result=shell4 [done]", `tool=bash; target=curl -H 'x-api-key: ${secret}' https://example.test; result=ok`, `usata la chiave ${secret}`] });
  assert.deepEqual(facts.files, ["README.md", "src/a.ts"]); assert.equal(facts.steps.length, 1);
  assert.doesNotMatch(JSON.stringify(facts), /Ab3dE5gH7j|tool=|shell4/);
  assert.doesNotMatch(activityChecklist({ title: "x", tasks: [{ id: "T01", title: "y", status: "failed", evidence: [secret] }] }, () => "fallita"), /Ab3dE5gH7j/);
}));

test("clearing the plan empties the lists shown in the interface and other chats read their own plan", () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-activity-"));
  try {
    GobidGroupPlanStore.open(dir, "uno").setCastle("a", "Lista A", ["primo"]);
    GobidGroupPlanStore.open(dir, "due").setCastle("b", "Lista B", ["secondo"]);
    const runtime = new GobidGroupRuntime();
    runtime.loadPlan(dir, "uno"); assert.equal(runtime.state().kingdom.castles.length, 1);
    runtime.resetPlan(dir, "uno"); assert.equal(runtime.state().kingdom.castles.length, 0);
    const read = storedPlanReader(() => ({ config: { sessionDir: dir }, session: { id: "due" } }) as never);
    assert.equal(read()[0]?.title, "Lista B"); assert.equal(read(), read(), "unchanged plans are not read again");
    GobidGroupPlanStore.open(dir, "due").mark("b", "T01", "running"); assert.equal(read()[0]?.tasks[0]?.status, "running");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("going to a task closes the screen and opens its section in the chat", () => inItalian(() => {
  const input = new BottomInput({ promptText: () => "> ", footerLines: () => [], hint: () => "", completion: () => null, onSubmit: async () => {}, onQuit() {} });
  const p = input as unknown as { active: boolean; alternateScreen: boolean; paintedRows: readonly string[]; cols(): number; rows(): number; paint(rows: readonly string[]): void };
  p.active = true; p.alternateScreen = true; p.cols = () => 100; p.rows = () => 20; p.paint = rows => { p.paintedRows = rows; };
  const task = (id: string) => ({ group: "shop", id, title: "Attività " + id }), view = () => p.paintedRows.map(plainText).join("\n");
  for (const id of ["T01", "T02", "T03"]) {
    input.updateTaskChapters(chapters => beginChapter(chapters, task(id), input.transcriptPosition(), Date.now()));
    input.write(Array.from({ length: 30 }, (_, index) => ` riga ${index} di ${id}`).join("\n") + "\n");
    input.updateTaskChapters(chapters => settleChapter(chapters, task(id), "completed", input.transcriptPosition(), Date.now()));
  }
  const screen = new ActivityScreen(() => [{ slug: "shop", title: "Negozio", tasks: ["T01", "T02", "T03"].map(id => ({ id, title: "Attività " + id, status: "completed" })) }], () => theme, "shop:T01",
    { chapters: () => input.viewedChapters(), jump: (group, id) => input.showTaskInChat(group, id) });
  try {
    input.showScreen(screen); assert.match(view(), /Tutto concluso/);
    screen.key("v", { name: "v" });
    assert.match(view(), /riga 0 di T01/); assert.doesNotMatch(view(), /Tutto concluso|di T03/);
    assert.equal(input.showTaskInChat("shop", "T99"), false);
  } finally { p.active = false; input.setStatus(null); }
}));
