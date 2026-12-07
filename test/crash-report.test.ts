import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { writeCrashReport } from "../src/core/crash-report.js";
import { BottomInput } from "../src/tui/bottom-input.js";
import { ReviewStore } from "../src/tui/review-store.js";
import { plainText, terminalWidth } from "../src/tui/terminal-text.js";

test("crash report records stack/runtime without dumping environment, rotates", () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-crash-"));
  try {
    const path = writeCrashReport(new Error("synthetic failure"), "test", dir)!;
    const row = JSON.parse(readFileSync(path, "utf8"));
    assert.match(row.error, /Error: synthetic failure/);
    assert.equal(row.origin, "test");
    assert.equal(row.pid, process.pid);
    assert.equal(typeof row.memory.rss, "number");
    assert.equal(row.env, undefined);
    writeFileSync(path, "x".repeat(1024 * 1024 + 1));
    assert.equal(writeCrashReport(new Error("second"), "test", dir), path);
    assert.ok(existsSync(path + ".previous"));
    assert.match(JSON.parse(readFileSync(path, "utf8")).error, /second/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("diagnostic failure cannot mask the original error", () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-crash-"));
  try {
    const file = join(dir, "not-a-directory");
    writeFileSync(file, "occupied");
    assert.equal(writeCrashReport(new Error("original"), "test", file), undefined);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

interface Probe {
  active: boolean;
  modal: unknown;
  buffer: string;
  captureImage(): Promise<void>;
  write(text: string): void;
  render(): void;
  cols(): number;
  layout(): { lines: string[] };
  roomStatus: { label: string; state: string } | null;
}
function probe(capture: () => Promise<string | null>, review = new ReviewStore()): Probe {
  const input = new BottomInput({ promptText: () => ">", footerLines: () => [], completion: () => null,
    hint: () => "", onSubmit: async () => {}, onQuit: () => {}, onCaptureImage: capture, review }) as unknown as Probe;
  input.render = () => {};
  return input;
}

test("clipboard rejection is contained instead of escaping a void handler", async () => {
  const review = new ReviewStore();
  const input = probe(async () => { throw new Error("clipboard offline"); }, review);
  input.active = true;
  let notice = "";
  input.write = (text) => { notice += text; };
  await assert.doesNotReject(input.captureImage());
  assert.equal(notice, "", "operational errors stay outside conversation scrollback");
  assert.equal(input.roomStatus?.state, "failed");
  assert.match(input.roomStatus!.label, /clipboard offline/);
  assert.match(review.entries()[0]?.output ?? "", /clipboard offline/);
  input.cols = () => 40;
  const rows = input.layout().lines;
  assert.match(plainText(rows.join(" ")), /clipboard offline/);
  for (const row of rows) assert.ok(terminalWidth(row) < 40);
  assert.equal(input.buffer, "");
});

test("late clipboard rejection does not replace feedback on a closed or modal input", async () => {
  for (const mode of ["closed", "modal"]) {
    let reject!: (error: Error) => void;
    const input = probe(() => new Promise((_resolve, fail) => { reject = fail; }));
    input.active = true;
    const pending = input.captureImage();
    if (mode === "closed") input.active = false;
    else input.modal = {};
    reject(new Error("obsolete failure"));
    await pending;
    assert.equal(input.roomStatus, null);
  }
});

test("late clipboard response does not mutate closed or modal input", async () => {
  for (const mode of ["closed", "modal"]) {
    let finish!: (text: string) => void;
    const input = probe(() => new Promise((resolve) => { finish = resolve; }));
    input.active = true;
    const pending = input.captureImage();
    if (mode === "closed") input.active = false;
    else input.modal = {};
    finish("img #1");
    await pending;
    assert.equal(input.buffer, "");
  }
});
