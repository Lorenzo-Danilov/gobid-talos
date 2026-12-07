import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { stdin, stdout } from "node:process";
import { Terminal } from "@xterm/headless";
import { NativeScrollback, type ScrollbackLine } from "../src/tui/native-scrollback.js";
import { BottomInput, NATIVE_SCROLL_MODE } from "../src/tui/bottom-input.js";
import { resumeReplay } from "../src/tui/session-replay.js";
import { makeTheme } from "../src/tui/branding.js";
import type { Session } from "../src/core/session.js";
import { plainText } from "../src/tui/terminal-text.js";

function terminal(t: TestContext, cols = 80, rows = 24) {
  const term = new Terminal({ cols, rows, scrollback: 20_000, allowProposedApi: true });
  t.after(() => term.dispose());
  const write = (data: string): Promise<void> => data ? new Promise(resolve => term.write(data, resolve)) : Promise.resolve();
  const lines = (): string[] => Array.from({ length: term.buffer.active.length }, (_, i) => term.buffer.active.getLine(i)!.translateToString(true));
  return { term, write, lines };
}
const composer = (value = "PROMPT", status = "MODEL") => ({ lines: [value, status], cursorRow: 0, cursorCol: 3 });

test("native scrollback retains the entire conversation once, preserves the shell and scrolls the composer away", async t => {
  const vt = terminal(t);
  const renderer = new NativeScrollback();
  const log: ScrollbackLine[] = [];
  await vt.write("SHELL-BEFORE-TALOS\r\n" + NATIVE_SCROLL_MODE);
  for (let i = 1; i <= 100; i++) {
    log.push({ id: i, text: `CHAT-${i}` });
    await vt.write(renderer.render(log, composer(), 80, 24));
  }
  assert.equal(vt.term.buffer.active.type, "normal");
  assert.ok(vt.term.buffer.active.baseY > 0, "the native scrollbar has actual history");
  const all = vt.lines();
  assert.equal(all.filter(line => line === "SHELL-BEFORE-TALOS").length, 1);
  assert.equal(all.filter(line => line === "PROMPT").length, 1);
  assert.equal(all.filter(line => line === "MODEL").length, 1);
  for (let i = 1; i <= 100; i++) assert.equal(all.filter(line => line === `CHAT-${i}`).length, 1, `message ${i}`);
  vt.term.scrollToTop();
  assert.ok(vt.term.buffer.active.viewportY < vt.term.buffer.active.baseY);
  const top = vt.lines().slice(vt.term.buffer.active.viewportY, vt.term.buffer.active.viewportY + 24);
  assert.equal(top.includes("PROMPT"), false, "the input is part of the terminal scroll, not sticky");
  await vt.write(renderer.render(log, composer("PROMPT", "MODEL-UPDATED"), 80, 24));
  assert.equal(vt.term.buffer.active.viewportY, 0, "background updates do not force a scrolled terminal to the bottom");
});

test("native tail edits, shrinking input and spinner updates do not add duplicate scrollback", async t => {
  const vt = terminal(t);
  const renderer = new NativeScrollback();
  const log = Array.from({ length: 30 }, (_, i) => ({ id: i + 1, text: `CHAT-${i + 1}` }));
  await vt.write(renderer.render(log, composer(), 80, 24));
  for (let i = 0; i < 20; i++) await vt.write(renderer.render(log, { lines: ["QUEUE", "PROMPT", `SPINNER-${i}`], cursorRow: 1, cursorCol: 5 }, 80, 24));
  await vt.write(renderer.render(log, composer("PROMPT-FINAL"), 80, 24));
  assert.equal(vt.lines().filter(line => line.startsWith("CHAT-")).length, 30);
  assert.equal(vt.lines().some(line => /QUEUE|SPINNER-/.test(line)), false);
  assert.equal(renderer.render(log, composer("PROMPT-FINAL"), 80, 24), "", "idle input produces no terminal output");
  await vt.write(renderer.release());
  assert.equal(vt.lines().filter(line => line.startsWith("CHAT-")).length, 30);
  assert.equal(vt.lines().some(line => /PROMPT|MODEL/.test(line)), false);
});

test("native resize reflows the live region and keeps old conversation rows", async t => {
  const vt = terminal(t);
  const renderer = new NativeScrollback();
  const log = Array.from({ length: 50 }, (_, i) => ({ id: i + 1, text: `CHAT-${i + 1}` }));
  await vt.write(renderer.render(log, composer("PROMPT " + "a".repeat(60)), 80, 24));
  vt.term.resize(40, 16);
  await vt.write(renderer.render(log, composer("PROMPT-SMALL"), 40, 16));
  const lines = vt.lines();
  assert.equal(lines.filter(line => line.startsWith("CHAT-")).length, 50);
  assert.equal(lines.filter(line => line.startsWith("PROMPT")).length, 1);
  assert.equal(lines.filter(line => line === "MODEL").length, 1);
  assert.equal(vt.term.buffer.active.cursorX, 2);
  vt.term.resize(100, 30);
  await vt.write(renderer.render(log, composer("PROMPT-LARGE"), 100, 30));
  assert.equal(vt.lines().filter(line => line.startsWith("CHAT-")).length, 50);
});

for (const [cols, rows, long] of [[80, 6, false], [80, 3, false], [20, 8, true], [40, 16, true]] as const) {
  test(`native resize to ${cols}x${rows} preserves partially archived rows without duplicates`, async t => {
    const vt = terminal(t);
    const renderer = new NativeScrollback();
    const log = Array.from({ length: 50 }, (_, i) => ({ id: i + 1,
      text: `CHAT-${String(i + 1).padStart(2, "0")}${long ? " " + "a".repeat(55) : ""}` }));
    await vt.write(renderer.render(log, { lines: ["PROMPT " + "a".repeat(60), "MODEL"], cursorRow: 0, cursorCol: 68 }, 80, 24));
    vt.term.resize(cols, rows);
    await vt.write(renderer.render(log, composer("PROMPT-SMALL"), cols, rows));
    for (let i = 1; i <= 50; i++) {
      const prefix = `CHAT-${String(i).padStart(2, "0")}`;
      assert.equal(vt.lines().filter(line => line.startsWith(prefix)).length, 1, prefix);
    }
    assert.equal(vt.lines().filter(line => line.startsWith("PROMPT")).length, 1);
    vt.term.resize(100, 30);
    await vt.write(renderer.render(log, composer("PROMPT-LARGE"), 100, 30));
    assert.equal(vt.lines().filter(line => line.startsWith("CHAT-")).length, 50);
    assert.equal(vt.lines().filter(line => line.startsWith("PROMPT")).length, 1);
  });
}

interface Probe {
  active: boolean;
  cols(): number;
  rows(): number;
  render(force?: boolean): void;
  feed(text: string, flush?: boolean): void;
}
function capture(action: () => void): string {
  const original = stdout.write;
  let out = "";
  stdout.write = ((chunk: unknown) => { out += String(chunk); return true; }) as typeof stdout.write;
  try { action(); } finally { stdout.write = original; }
  return out;
}
function input(nativeScroll = true) {
  const ui = new BottomInput({ promptText: () => "PROMPT", footerLines: () => [], completion: () => null,
    hint: () => "HINT", onSubmit: async () => {}, onQuit: () => {}, nativeScroll,
  });
  const probe = ui as unknown as Probe;
  probe.active = true;
  probe.cols = () => 80; probe.rows = () => 24;
  return { ui, probe };
}

for (const cols of [40, 80]) for (const margin of [-6, -1, 0, 1]) {
  test(`image paste at the input wrap boundary leaves one editable draft (${cols}, ${margin})`, async t => {
    const vt = terminal(t, cols, 24);
    let resolveImage!: (ref: string) => void;
    const ui = new BottomInput({ promptText: () => "> ", footerLines: () => [], completion: () => null,
      hint: () => "", onSubmit: async () => {}, onQuit: () => {}, nativeScroll: true,
      attachmentStyle: text => `\x1b[36m${text}\x1b[0m`,
      onCaptureImage: () => new Promise(resolve => { resolveImage = resolve; }),
    });
    const probe = ui as unknown as Probe & { buffer: string; cursor: number; captureImage(): Promise<void> };
    probe.active = true;
    probe.cols = () => cols; probe.rows = () => 24;
    t.after(() => { capture(() => ui.requestQuit()); });
    let output = "";
    const render = probe.render.bind(probe);
    probe.render = () => { output += capture(() => render()); };
    const flush = async () => { await vt.write(output); output = ""; };
    ui.write(Array.from({ length: 40 }, (_, i) => `CHAT-${i}`).join("\n"));
    const draft = "DRAFT-" + "x".repeat(cols - 5 - 6 + margin);
    probe.feed(draft);
    await flush();
    const pending = probe.captureImage();
    await flush();
    resolveImage("img #1");
    await pending;
    await flush();
    probe.feed(" after");
    await flush();
    assert.equal(probe.buffer, draft + "img #1 after");
    assert.equal(vt.lines().filter(line => line.includes("DRAFT-")).length, 1, vt.lines().join("\n"));
    assert.equal(vt.lines().filter(line => line.includes("after")).length, 1, vt.lines().join("\n"));
    const cursorLine = vt.term.buffer.active.getLine(vt.term.buffer.active.baseY + vt.term.buffer.active.cursorY)!;
    assert.ok(cursorLine.translateToString(true).slice(0, vt.term.buffer.active.cursorX).endsWith("after"),
      "the terminal cursor stays at the end of the editable draft");
    probe.feed("\x7f".repeat("img #1 after".length));
    await flush();
    assert.equal(probe.buffer, draft);
    assert.equal(vt.lines().filter(line => line.includes("DRAFT-")).length, 1);
    assert.ok(vt.lines().every(line => !/img #1|after/.test(line)), "shrinking the draft leaves no stale attachment row");
    for (let i = 0; i < 40; i++) assert.equal(vt.lines().filter(line => line === `CHAT-${i}`).length, 1);
  });
}

test("BottomInput uses native history by default; queue screens restore it and include messages received while open", async t => {
  const vt = terminal(t);
  const { ui, probe } = input();
  await vt.write("SHELL\r\n");
  const chat = capture(() => ui.write(Array.from({ length: 80 }, (_, i) => `CHAT-${i}`).join("\n")));
  assert.doesNotMatch(chat, /\x1b\[\?1049h|\x1b\[2J|\x1b\[3J/);
  await vt.write(chat);
  await vt.write(capture(() => ui.showQueue()));
  assert.equal(vt.term.buffer.active.type, "alternate");
  await vt.write(capture(() => ui.write("ARRIVED-WHILE-QUEUE-OPEN")));
  await vt.write(capture(() => probe.feed("\x1b", true)));
  assert.equal(vt.term.buffer.active.type, "normal");
  assert.equal(vt.lines().filter(line => line.startsWith("CHAT-")).length, 80);
  assert.equal(vt.lines().filter(line => line === "ARRIVED-WHILE-QUEUE-OPEN").length, 1);
  await vt.write(capture(() => ui.requestQuit()));
  assert.equal(vt.lines().filter(line => line.startsWith("CHAT-")).length, 80);
  assert.equal(vt.term.buffer.active.type, "normal");
});

test("paused input yields stdout, supports temporary selectors and appends buffered messages on resume", async t => {
  const vt = terminal(t);
  const { ui } = input();
  const wasPaused = stdin.isPaused();
  const wasRaw = stdin.isRaw;
  t.after(() => {
    capture(() => ui.requestQuit());
    if (typeof stdin.setRawMode === "function") stdin.setRawMode(Boolean(wasRaw));
    if (wasPaused) stdin.pause();
  });
  await vt.write(capture(() => ui.write("BEFORE-PAUSE")));
  await vt.write(capture(() => ui.pause()));
  await vt.write("EXTERNAL-OUTPUT\r\n");
  assert.equal(capture(() => { ui.write("DURING-PAUSE"); ui.refresh(); }), "");
  await vt.write(capture(() => ui.setOverlay(["SELECTOR"])));
  assert.equal(vt.term.buffer.active.type, "alternate");
  assert.ok(vt.lines().some(line => line === "SELECTOR"));
  assert.equal(capture(() => ui.setOverlay(null)), "");
  await vt.write(capture(() => ui.resume()));
  assert.equal(vt.term.buffer.active.type, "normal");
  for (const line of ["BEFORE-PAUSE", "EXTERNAL-OUTPUT", "DURING-PAUSE"]) {
    assert.equal(vt.lines().filter(item => item === line).length, 1);
  }
});

test("native history outlives the 5000-line memory viewport and keeps expanded archived tool details readable", async t => {
  const vt = terminal(t);
  const { ui } = input();
  let fold = 0;
  await vt.write(capture(() => {
    fold = ui.openFold(ui.logLength(), "TOOLS-COLLAPSED");
    ui.write("DETAIL-A\nDETAIL-B");
    ui.closeFold(fold);
    ui.write(Array.from({ length: 30 }, (_, i) => `CHAT-${i}`).join("\n"));
  }));
  assert.equal(vt.lines().some(line => line === "DETAIL-A"), false);
  await vt.write(capture(() => { assert.equal(ui.expandFold(fold), true); }));
  assert.equal(vt.lines().filter(line => line.endsWith("DETAIL-A")).length, 1);
  assert.equal(vt.lines().filter(line => line.endsWith("DETAIL-B")).length, 1);
  await vt.write(capture(() => ui.write(Array.from({ length: 5100 }, (_, i) => `LONG-${i}`).join("\n"))));
  assert.equal(vt.lines().filter(line => line.startsWith("LONG-")).length, 5100);
  assert.equal(vt.lines().filter(line => line.startsWith("CHAT-")).length, 30);
  assert.equal(ui.logLength(), 5000);
  capture(() => ui.requestQuit());
});


test("archived history costs logarithmic reads per spinner frame", () => {
  const renderer = new NativeScrollback();
  const log = Array.from({ length: 20000 }, (_, i) => ({ id: i * 2 + 1, text: `ROW-${i}` }));
  renderer.render(log, composer(), 80, 24);
  let reads = 0;
  const counted = new Proxy(log, { get(target, key, receiver) {
    if (typeof key === "string" && /^\d+$/.test(key)) reads++;
    return Reflect.get(target, key, receiver);
  } });
  assert.equal(renderer.render(counted, composer(), 80, 24), "");
  assert.ok(reads < 40, `${reads} rows accessed for an unchanged 20k-row log`);
  log.push({ id: 50001, text: "NEW-ROW" });
  assert.match(renderer.render(log, composer(), 80, 24), /NEW-ROW/);
});

for (const inOverlay of [false, true]) {
  test(`changing session clears native history and folds, overlay=${inOverlay}`, async t => {
    const vt = terminal(t);
    const { ui, probe } = input();
    await vt.write(capture(() => {
      ui.write(Array.from({ length: 80 }, (_, i) => `OLD-${i}`).join("\n"));
      ui.openFold(ui.logLength(), "OLD-FOLD");
      ui.write("OLD-DETAIL");
      ui.closeFold(1);
      if (inOverlay) ui.setOverlay(["OLD-OVERLAY"]);
    }));
    await vt.write(capture(() => ui.clearConversation()));
    assert.equal(ui.logLength(), 0);
    assert.equal(ui.expandAllFolds(), 0);
    assert.equal(vt.term.buffer.active.type, "normal");
    assert.ok(vt.lines().every(line => !line.includes("OLD-")));
    await vt.write(capture(() => ui.write("NEW-SESSION")));
    await vt.write(capture(() => ui.refresh()));
    await vt.write(capture(() => ui.setOverlay(["TEMPORARY"])));
    await vt.write(capture(() => ui.setOverlay(null)));
    assert.equal(vt.lines().filter(line => line === "NEW-SESSION").length, 1);
    assert.ok(vt.lines().every(line => !line.includes("OLD-")));
    probe.active = false;
  });
}

test("resumed conversation reflows Markdown on resize without losing text or the draft", async t => {
  const vt = terminal(t);
  const { ui, probe } = input();
  const theme = makeTheme({ accentColor: "cyan", mutedColor: "gray", prompt: "> " } as any);
  const saved = { id: "responsive", name: null, nodeChain: () => [
    { message: { role: "user", content: [{ type: "text", text: "Domanda con tutti i dettagli originali." }] } },
    { message: { role: "assistant", content: [{ type: "text", text: "# Risultato\n\nParagrafo abbastanza lungo per andare a capo quando il terminale viene ristretto.\n\n```ts\nconst risultato = calcolaValoreCompleto();\n```\n\n| Campo | Valore |\n| --- | --- |\n| stato | completato |\n\nFINE-RISPOSTA" }] } },
  ] } as unknown as Session;
  await vt.write(capture(() => ui.replayConversation(width => resumeReplay(saved, theme, width))));
  await vt.write(capture(() => probe.feed("bozza da conservare")));
  for (const [columns, rows] of [[32, 12], [110, 30], [40, 10]]) {
    vt.term.resize(columns!, rows!);
    probe.cols = () => columns!;
    probe.rows = () => rows!;
    await vt.write(capture(() => probe.render(true)));
    const text = vt.lines().join("\n");
    assert.match(text, /Domanda con tutti/);
    assert.match(text, /originali\./);
    assert.match(text, /ristretto\./);
    assert.match(text, /completato/);
    assert.equal(vt.lines().filter(line => line.includes("FINE-RISPOSTA")).length, 1);
    assert.match(text, /bozza da conservare/);
  }
  probe.active = false;
});

test("alternate viewport retains the whole resumed conversation beyond 5000 lines", async t => {
  const vt = terminal(t);
  const { ui, probe } = input(false);
  await vt.write(capture(() => ui.write(Array.from({ length: 5100 }, (_, i) => `HISTORY-${i}`).join("\n"))));
  assert.equal(ui.logLength(), 5100);
  (probe as Probe & { scrollOffset: number }).scrollOffset = 5100;
  await vt.write(capture(() => probe.render(true)));
  assert.ok(vt.lines().some(line => line.includes("HISTORY-0")));
  await vt.write(capture(() => ui.clearConversation()));
  assert.equal(ui.logLength(), 0);
  assert.ok(vt.lines().every(line => !line.includes("HISTORY-")));
  capture(() => ui.requestQuit());
});

test("compaction indicator is transient, timed and restores normal status", () => {
  const { ui, probe } = input();
  try {
    const started = capture(() => { ui.setStatus("working"); ui.setCompacting(true); });
    const startedPlain = started.replace(/\x1b\[[0-9;]*m/g, "");
    assert.match(startedPlain, /Compacting context|Compattazione del contesto/);
    assert.match(startedPlain, /0s/);
    assert.match(startedPlain, /Esc to interrupt|Esc interrompe/);
    assert.match(startedPlain, /Making room to continue|Creo spazio per continuare/);
    const stopped = capture(() => ui.setCompacting(false));
    assert.doesNotMatch(stopped, /Making room to continue|Creo spazio per continuare/);
    assert.doesNotMatch(stopped, /Compacting context|Compattazione del contesto/);
    assert.match(plainText(stopped), /working|Al lavoro/, "the run status from before compaction is restored");
  } finally { capture(() => ui.setStatus(null)); probe.active = false; }
});

test("full-height resume overlay hides the chat and restores it on close", async t => {
  const vt = terminal(t);
  const { ui, probe } = input();
  await vt.write(capture(() => ui.write("PRIVATE-CHAT\n")));
  await vt.write(capture(() => ui.setOverlay(Array.from({ length: 23 }, (_, i) => i === 0 ? "Resume a previous session" : `Picker row ${i}`))));
  assert.ok(!vt.lines().some(line => line.includes("PRIVATE-CHAT")));
  assert.ok(vt.lines()[0]?.includes("Resume a previous session"));
  await vt.write(capture(() => ui.setOverlay(null)));
  assert.ok(vt.lines().some(line => line.includes("PRIVATE-CHAT")));
  probe.active = false;
});

test("status animation repaints only its row without erasing the composer", async t => {
  const vt = terminal(t);
  const renderer = new NativeScrollback();
  const view = (status: string) => ({ lines: [status, "CONTEXT METER", "COMPOSER DRAFT", "MODEL FOOTER"], cursorRow: 2, cursorCol: 7 });
  await vt.write(renderer.render([], view("Running command 9s"), 80, 24));
  const before = { x: vt.term.buffer.active.cursorX, y: vt.term.buffer.active.cursorY };
  const delta = renderer.render([], view("Running command 10s"), 80, 24);
  assert.ok(!delta.includes("\x1b[J"), "must not erase below the status row");
  assert.ok(!/COMPOSER|CONTEXT|FOOTER/.test(delta), "unchanged rows must not be rewritten");
  assert.equal((delta.match(/\x1b\[2K/g) ?? []).length, 1);
  await vt.write(delta);
  assert.equal(vt.lines().filter(line => line === "COMPOSER DRAFT").length, 1);
  assert.deepEqual({ x: vt.term.buffer.active.cursorX, y: vt.term.buffer.active.cursorY }, before);
});

test("status label has stable styling and the stop hint stays right aligned", () => {
  const { ui, probe } = input();
  const status = ui as unknown as { statusLine(): string; frame: number; startedAt: number };
  try {
    capture(() => { ui.setStatus("Running command"); ui.setStatusTool("bash"); });
    const lines = [9, 59, 60, 3599, 3600].map((seconds, frame) => {
      status.frame = frame;
      status.startedAt = Date.now() - seconds * 1000;
      return status.statusLine();
    });
    const positions = lines.map(line => plainText(line).trimEnd().length);
    assert.ok(positions.every(position => position === positions[0]));
    assert.ok(lines.every(line => !/Esc/i.test(plainText(line))), "the compact status row has no Esc hint");
    assert.ok(lines.every(line => /Running command|Comando in esecuzione|Al lavoro/.test(plainText(line))));
    status.frame = 5; const first = status.statusLine();
    status.frame = 6; const next = status.statusLine();
    assert.equal(plainText(first), plainText(next));
    assert.notEqual(first, next, "the shimmer should repaint color without moving text");
  } finally { capture(() => ui.setStatus(null)); probe.active = false; }
});

test("withdrawn unanswered prompt rows disappear from committed scrollback without deleting surrounding messages",async t=>{
 const vt=terminal(t),renderer=new NativeScrollback();t.after(()=>renderer.dispose());
 const log=Array.from({length:50},(_,index)=>({id:index+1,text:`KEEP-${index+1}`}));
 log[9]={id:10,text:'CANCELLED-PROMPT'};log[10]={id:11,text:'CANCELLED-REFERENCES'};
 await vt.write(renderer.render(log,composer(),80,24));assert.ok(renderer.isCommitted(11));
 renderer.omitRange(10,11);
 await vt.write(renderer.render(log.filter(row=>row.id<10||row.id>11),composer(),80,24));
 const visible=vt.lines().join('\n');
 assert.doesNotMatch(visible,/CANCELLED/);assert.match(visible,/KEEP-9/);assert.match(visible,/KEEP-12/);
 assert.equal(vt.lines().filter(line=>line==='KEEP-12').length,1);
});
