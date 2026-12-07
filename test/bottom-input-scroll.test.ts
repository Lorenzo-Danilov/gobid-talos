import { test } from "node:test";
import assert from "node:assert/strict";
import { BottomInput, changedFrameRows, INTERACTIVE_MOUSE_MODE, NATIVE_SELECTION_MODE } from "../src/tui/bottom-input.js";

test("bottom-input: selezione nativa senza cattura mouse, alternate scroll abilitato", () => {
  for (const mode of [1000, 1002, 1003, 1006]) {
    assert.ok(NATIVE_SELECTION_MODE.includes(`\x1b[?${mode}l`));
    assert.ok(!NATIVE_SELECTION_MODE.includes(`\x1b[?${mode}h`));
  }
  assert.ok(NATIVE_SELECTION_MODE.includes("\x1b[?1007h"));
});

interface BottomInputProbe {
  readonly history: string[];
  buffer: string;
  scrollOffset: number;
  onArrow(dir: "up" | "down"): void;
}

function createProbe(): BottomInputProbe {
  return new BottomInput({
    promptText: () => ">",
    footerLines: () => [],
    completion: () => null,
    hint: () => "",
    onSubmit: async () => {},
    onQuit: () => {},
  }) as unknown as BottomInputProbe;
}

test("registered commands wait behind the active turn unless declared immediate", async () => {
  const live: string[] = [];
  const input = new BottomInput({ promptText: () => ">", footerLines: () => [], completion: () => null, hint: () => "",
    onSubmit: async () => {}, onQuit: () => {}, onCommandDuringRun: async line => { live.push(line); },
    queueCommandDuringRun: line => line === "/deferred" });
  const probe = input as unknown as { running: boolean; active: boolean; render(): void; dispatch(line: string): void;
    queue: { length: number; takeNext(): { text: string; delivery: string } | null } };
  probe.running = true; probe.active = true; probe.render = () => {};
  probe.dispatch("/deferred"); assert.equal(probe.queue.length, 1); assert.deepEqual(live, []);
  probe.dispatch("/immediate"); await new Promise<void>(resolve => setImmediate(resolve));
  assert.deepEqual(live, ["/immediate"]); assert.equal(probe.queue.takeNext()?.text, "/deferred");
  probe.active = false;
});

function waitForArrowBurst(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 100));
}

test("bottom-input: una wheel da tre frecce scorre la chat senza richiamare la history", async () => {
  const input = createProbe();
  input.history.push("prompt precedente");

  input.onArrow("up");
  input.onArrow("up");
  input.onArrow("up");
  await waitForArrowBurst();

  assert.equal(input.scrollOffset, 6);
  assert.equal(input.buffer, "");

  input.onArrow("up");
  assert.equal(input.scrollOffset, 8);
  assert.equal(input.buffer, "");
});

test("bottom-input: una freccia su isolata conserva la navigazione della history", async () => {
  const input = createProbe();
  input.history.push("prompt precedente");

  input.onArrow("up");
  await waitForArrowBurst();

  assert.equal(input.scrollOffset, 0);
  assert.equal(input.buffer, "prompt precedente");
});

test("bottom-input: il secondo evento avvia subito lo scroll senza attendere il silenzio", () => {
  const input = createProbe();
  input.history.push("non richiamare");
  input.onArrow("up");
  assert.equal(input.scrollOffset, 0);
  input.onArrow("up");
  assert.equal(input.scrollOffset, 4);
  for (let i = 0; i < 30; i += 1) {
    input.onArrow("up");
    assert.equal(input.scrollOffset, (i + 3) * 2);
  }
  assert.equal(input.buffer, "");
});

test("bottom-input: nel viewport scrollato anche un singolo evento e' immediato", () => {
  const input = createProbe();
  input.scrollOffset = 10;
  input.onArrow("down");
  assert.equal(input.scrollOffset, 9);
  input.onArrow("up");
  assert.equal(input.scrollOffset, 11);
});

test("bottom-input: inversione al fondo resta scroll durante la stessa raffica", () => {
  const input = createProbe();
  input.history.push("non richiamare");
  input.onArrow("up");
  input.onArrow("up");
  input.onArrow("down");
  input.onArrow("down");
  assert.equal(input.scrollOffset, 0);
  input.onArrow("up");
  assert.equal(input.scrollOffset, 2);
  assert.equal(input.buffer, "");
});

test("bottom-input: una raffica accorpa il rendering in un solo frame", async () => {
  const input = createProbe() as BottomInputProbe & {
    active: boolean; render(): void; scrollBy(delta: number): void;
  };
  let frames = 0;
  input.active = true;
  input.render = () => { frames += 1; };
  for (let i = 0; i < 40; i += 1) input.scrollBy(1);
  assert.equal(input.scrollOffset, 40);
  assert.equal(frames, 0);
  await new Promise(resolve => setTimeout(resolve, 30));
  assert.equal(frames, 1);
  input.active = false;
});

test("bottom-input: rotella SGR scorre quattro righe, il rilascio non scorre", () => {
  const input = createProbe() as BottomInputProbe & { handleMouse(button: number, x: number, y: number, press: boolean): void };
  input.handleMouse(64, 1, 1, true);
  assert.equal(input.scrollOffset, 4);
  input.handleMouse(64, 1, 1, false);
  assert.equal(input.scrollOffset, 4);
  input.handleMouse(65, 1, 1, true);
  assert.equal(input.scrollOffset, 0);
});

test("bottom-input: il frame differenziale ridisegna soltanto le righe cambiate", () => {
  const previous = ["messaggio 1", "messaggio 2", "stato ✶", "input"];
  const next = ["messaggio 1", "messaggio 2", "stato ✸", "input"];

  assert.deepEqual(changedFrameRows(previous, next), [2]);
  assert.deepEqual(changedFrameRows(previous, next, true), [0, 1, 2, 3]);
});

test("bottom-input: contesto sopra e badge dinamici sotto input senza spostare il cursore", () => {
  let model = "model-a";
  const input = new BottomInput({
    promptText: () => ">", footerLines: () => ["Contesto~ 25%"],
    belowInputLines: () => [`[${model}] [effort: high]`],
    completion: () => null, hint: () => "", onSubmit: async () => {}, onQuit: () => {},
  });
  const probe = input as unknown as { cols(): number; layout(): { lines: string[]; inputStart: number; inputRows: number; cursorRow: number } };
  for (const width of [32, 80]) {
    probe.cols = () => width;
    const view = probe.layout();
    assert.match(view.lines[view.inputStart - 1]!, /Contesto/);
    assert.equal(view.lines[view.inputStart + view.inputRows], `[${model}] [effort: high]`);
    assert.equal(view.cursorRow, view.inputStart);
  }
  model = "model-b";
  assert.ok(probe.layout().lines.some(line => line.includes("model-b")));
});


test("terminal environment defaults to a dedicated screen with mouse reporting", () => {
  const input = createProbe() as unknown as { nativeScroll: boolean };
  assert.equal(input.nativeScroll, false);
  assert.ok(INTERACTIVE_MOUSE_MODE.includes("\x1b[?1002h"));
  assert.ok(INTERACTIVE_MOUSE_MODE.includes("\x1b[?1006h"));
  assert.ok(!INTERACTIVE_MOUSE_MODE.includes("\x1b[?1003h"));
});

test('replayed memory operations retain one expandable group including failures',()=>{
 const entries:Record<string,unknown>={a:{tool:'memory_save',state:'ok',target:'saved',output:'memoria creata'},b:{tool:'memory_read',state:'error',target:'read',output:'failed'}};
 const input=new BottomInput({promptText:()=>'>',footerLines:()=>[],completion:()=>null,hint:()=>'',onSubmit:async()=>{},onQuit:()=>{},review:{toolEntry:(id:string)=>entries[id]} as never});
 const probe=input as unknown as {log:string[];logIds:number[];folds:{start:number;end:number;summary:string;expanded:boolean}[];applyReplayToolRegions():void};
 probe.log=['save','saved','read','failed'];probe.logIds=[1,2,3,4];
 input.setReplayToolRegions([{start:0,end:1,callId:'a'},{start:1,end:2,callId:'a'},{start:2,end:3,callId:'b'},{start:3,end:4,callId:'b'}]);
 probe.applyReplayToolRegions();assert.equal(probe.folds.length,1);
 assert.match(probe.folds[0]!.summary,/Memorie|Memories/);assert.match(probe.folds[0]!.summary,/errori: 1|errors: 1/);
 assert.equal(probe.folds[0]!.start,0);assert.equal(probe.folds[0]!.end,4);assert.equal(probe.folds[0]!.expanded,false);
 assert.deepEqual(probe.log,['save','saved','read','failed']);
});
