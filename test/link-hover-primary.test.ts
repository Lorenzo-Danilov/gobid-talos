import { test } from "node:test";
import assert from "node:assert/strict";
import { BottomInput } from "../src/tui/bottom-input.js";
import { copyPrimary, primaryAvailable, readPrimaryText } from "../src/tui/clipboard-text.js";
import { hoverAddress, PointerShape } from "../src/tui/link-hover.js";
import { plainText } from "../src/tui/terminal-text.js";

const tick = () => new Promise(resolve => setImmediate(resolve));
const link = (label: string, href: string) => "\x1b]8;;" + href + "\x1b\\" + label + "\x1b]8;;\x1b\\";

test("the address is shown without credentials, secrets or misleading characters", () => {
  const token = "ghp_" + "A1b2C3d4E5f6".repeat(3), cyrillic = String.fromCodePoint(0x43e);
  assert.equal(hoverAddress("https://utente:segreto@esempio.it/a?b=1"), "https://esempio.it/a?b=1");
  assert.ok(!hoverAddress("https://esempio.it/?t=" + token)!.includes(token));
  assert.match(hoverAddress("https://g" + cyrillic + "ogle.com/")!, /^https:\/\/xn--/);
  assert.match(hoverAddress("https://esempio.it/" + String.fromCodePoint(0x202e))!, /%E2%80%AE$/);
  for (const href of ["talos-tasks:open", "javascript:alert(1)", "non un link", undefined]) assert.equal(hoverAddress(href), undefined);
});

test("the pointer shape is written only when it changes", () => {
  const out: string[] = [], shape = new PointerShape(text => out.push(text), true);
  shape.set(false); shape.set(true); shape.set(true); shape.set(false);
  assert.deepEqual(out, ["\x1b]22;pointer\x1b\\", "\x1b]22;\x1b\\"]);
  new PointerShape(() => assert.fail(), false).set(true);
});

function composer(primary?: { copy(text: string): Promise<boolean>; read(): Promise<string | null> }) {
  const copied: string[] = [];
  const ui = new BottomInput({ promptText: () => "> ", footerLines: () => [], hint: () => "", completion: () => null, onSubmit: async () => { throw new Error("must not send"); }, onQuit() {},
    copySelection: async text => { copied.push(text); return true; }, ...(primary ? { primarySelection: primary } : {}) });
  const p = ui as unknown as { active: boolean; alternateScreen: boolean; buffer: string; paintedRows: readonly string[]; copyNoticeTimer?: NodeJS.Timeout;
    linkButtons: readonly { row: number; start: number; href: string }[]; cols(): number; rows(): number; feed(s: string): void };
  p.active = true; p.alternateScreen = true; p.cols = () => 80; p.rows = () => 20;
  return { ui, p, copied, close: () => { clearTimeout(p.copyNoticeTimer); p.active = false; } };
}

async function quietly(run: (out: string[]) => Promise<void>): Promise<void> {
  const original = process.stdout.write, out: string[] = [];
  process.stdout.write = ((chunk: string) => { out.push(String(chunk)); return true; }) as typeof process.stdout.write;
  try { await run(out); } finally { process.stdout.write = original; }
}

test("hovering a link shows its address and a hand, leaving removes both", async () => {
  await quietly(async out => {
    const f = composer();
    try {
      f.ui.write("\n" + link("documento", "https://esempio.it/guida") + "\n"); f.ui.refresh(); await new Promise(resolve => setTimeout(resolve, 40));
      const button = f.p.linkButtons.find(item => item.href.startsWith("https://esempio.it"))!;
      assert.ok(button);
      f.p.feed(`\x1b[<35;${button.start};${button.row}M`);
      assert.match(plainText(f.p.paintedRows[button.row === 1 ? 1 : 0]!), /https:\/\/esempio\.it\/guida/);
      assert.match(plainText(f.p.paintedRows[button.row - 1]!), /documento/);
      assert.ok(out.join("").includes("\x1b]22;pointer"));
      f.p.feed("\x1b[<35;70;12M");
      assert.doesNotMatch(f.p.paintedRows.map(plainText).join("\n"), /esempio\.it/);
      assert.ok(out.join("").includes("\x1b]22;\x1b"));
    } finally { f.close(); }
  });
});

test("a mouse selection fills the primary selection and the middle button pastes it once", async () => {
  await quietly(async () => {
    const primary: string[] = [];
    const f = composer({ copy: async text => { primary.push(text); throw new Error("assente"); }, read: async () => "dal primario" });
    try {
      f.ui.write("parola scelta\n"); f.ui.refresh(); await new Promise(resolve => setTimeout(resolve, 40));
      const row = f.p.paintedRows.findIndex(line => plainText(line).includes("parola scelta")) + 1, column = plainText(f.p.paintedRows[row - 1]!).indexOf("parola") + 1;
      f.p.feed(`\x1b[<0;${column};${row}M`); f.p.feed(`\x1b[<32;${column + 5};${row}M`); f.p.feed(`\x1b[<0;${column + 5};${row}m`);
      await tick();
      assert.deepEqual([primary, f.copied], [["parola"], ["parola"]], "a missing primary does not touch the copy");
      f.p.feed("\x1b[<1;5;5M"); f.p.feed("\x1b[<1;5;5m"); await tick();
      f.p.feed("\x1b[200~dal primario\x1b[201~");
      assert.equal(f.p.buffer, "dal primario");
    } finally { f.close(); }
  });
});

test("the primary selection exists only on Linux desktops", async () => {
  assert.equal(primaryAvailable("linux", { DISPLAY: ":0" }), true);
  assert.equal(primaryAvailable("linux", { DISPLAY: ":0", WSL_DISTRO_NAME: "x" }), false);
  assert.equal(primaryAvailable("darwin", { DISPLAY: ":0" }), false);
  const used: string[] = [];
  assert.equal(await copyPrimary("x", async spec => { used.push([spec.command, ...spec.args].join(" ")); return spec.command === "xsel"; }, "linux", { DISPLAY: ":0", WAYLAND_DISPLAY: "w" }), true);
  assert.deepEqual(used, ["wl-copy --primary", "xclip -selection primary", "xsel --primary --input"]);
  assert.equal(await readPrimaryText(async command => ({ status: command === "xclip" ? 0 : 1, bytes: Buffer.from("ciao") }) as never, "linux", { DISPLAY: ":0", WAYLAND_DISPLAY: "w" }), "ciao");
});
