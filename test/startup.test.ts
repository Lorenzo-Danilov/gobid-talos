import { test } from "node:test";
import assert from "node:assert/strict";
import { buildTerminalStartup, buildStartupRuntime } from "../src/tui/startup.js";
import { buildTerminalWelcome } from "../src/tui/status-line.js";
import { makeTheme } from "../src/tui/branding.js";
import { BUILTIN_THEMES } from "../src/tui/theme.js";
import { getLanguage, setLanguage, SUPPORTED_LANGUAGES } from "../src/tui/i18n.js";
import type { TalosUiConfig } from "../src/core/config.js";
import { Terminal } from "@xterm/headless";
import { NativeScrollback } from "../src/tui/native-scrollback.js";
import { BottomInput } from "../src/tui/bottom-input.js";
import type { TuiTheme } from "../src/tui/branding.js";
import { plainText, terminalWidth } from "../src/tui/terminal-text.js";
import { talosArtwork } from "../src/tui/talos-art.js";
import { BUILTIN_COMMANDS } from "../src/tui/commands.js";

const theme = new Proxy({}, { get: () => (s: string) => s }) as TuiTheme;

test("startup fits narrow terminals, sanitizes session values and reflects model and permission changes", () => {
  for (const width of [16, 28, 40, 64, 80, 120]) for (const fast of [false, true]) {
    const data = { model: "provider/gpt-6-astra", effort: "high", fast, permissions: "auto",
      cwd: "C:\\progetto 日本語\\cartella-lunga\\workspace\x1b[2J", sessionLabel: "Chat\x1b]0;hidden\x07", width };
    const lines = [...buildTerminalStartup(data, theme), buildStartupRuntime(data, theme)];
    assert.ok(lines.every(line => terminalWidth(line) < width), `width ${width}`);
    assert.doesNotMatch(lines.join("\n"), /\x1b\[2J|\x1b\]0;|hidden/);
    if (width >= 40) assert.equal(/\bfast\b/.test(lines.join("\n")), fast);
    if (width >= 64) {
      assert.match(lines.join("\n"), /gpt-6-astra high/);
      assert.match(lines.join("\n"), /Revisione automatica/);
    }
  }
  const normal = buildTerminalStartup({ model: "local/different-model", cwd: "/work", permissions: "normal", width: 80 }, theme).join("\n");
  assert.match(normal, /different-model/);
  assert.match(normal, /Conferma azioni/);
  assert.doesNotMatch(normal, /Senza conferme|fast|gpt-6-astra/);
});

test("startup placeholder stays out of submitted text and modal answers; padding preserves cursor placement", async () => {
  const sent: string[] = [];
  const ui = new BottomInput({ promptText: () => "> ", placeholder: () => "Chiedi a Talos di fare qualcosa",
    composerPadding: () => true, footerLines: () => [], hint: () => "", completion: () => null,
    onSubmit: async text => { sent.push(text); }, onQuit: () => {} });
  const p = ui as unknown as { active: boolean; buffer: string; cursor: number; render(): void; feed(s: string): void;
    layout(): { lines: string[]; cursorRow: number; cursorCol: number; inputStart: number }; };
  p.active = true; p.render = () => {};
  const empty = p.layout();
  assert.match(empty.lines[empty.inputStart]!, /Chiedi a Talos/);
  assert.equal(empty.cursorRow, empty.inputStart);
  assert.equal(empty.cursorCol, 4);
  p.feed("\r");
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(sent, []);
  p.feed("ciao");
  assert.doesNotMatch(p.layout().lines.join("\n"), /Chiedi a Talos/);
  const answer = ui.promptInput("Ambiente?");
  assert.doesNotMatch(p.layout().lines.join("\n"), /Chiedi a Talos/);
  p.feed("test\r");
  assert.equal(await answer, "test");
  assert.equal(p.buffer, "ciao");
  p.feed("\r");
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(sent, ["ciao"]);
});


test("startup keeps a stable frame, aligns metadata and abbreviates paths without orphaned rows", () => {
  const original = getLanguage();
  setLanguage("en");
  try {
    const data = { model: "chatgpt/gpt-6-astra", effort: "xhigh", cwd: "C:\\Users\\l.danilov\\Desktop\\gobidgroup", permissions: "auto", width: 92 };
    const lines = buildTerminalStartup(data, theme);
    const frameWidth = terminalWidth(lines[0]!);
    assert.ok(lines.filter(line => /^ [╭│╰]/.test(line)).every(line => terminalWidth(line) === frameWidth));
    assert.match(lines[1]!, />_ GobidGroup Talos\s+v\d+\.\d+\.\d+/);
    assert.match(lines.join("\n"), /Developed by GobidGroup/);
    setLanguage("it");
    assert.match(buildTerminalStartup(data, theme).join("\n"), /Sviluppato da GobidGroup/);
    setLanguage("en");
    assert.match(lines.join("\n"), /Workspace\s+C:\\Users\\l.danilov\\Desktop\\gobidgroup/);
    assert.match(lines.join("\n"), /Permissions\s+! Auto review/);
    const model = lines.find(line => line.includes("gpt-6-astra"))!;
    const workspace = lines.find(line => line.includes(data.cwd))!;
    assert.equal(model.indexOf("gpt-6-astra"), workspace.indexOf(data.cwd));
    assert.doesNotMatch(lines.join("\n"), /\/model/);
    for (const cwd of ["C:\\Users\\someone\\a-very-long-folder\\another-folder\\gobidgroup", "/home/someone/a-very-long-folder/another-folder/gobidgroup"]) {
      const narrow = buildTerminalStartup({ ...data, cwd, width: 64 }, theme);
      assert.equal(narrow.length, buildTerminalStartup({ ...data, width: 64 }, theme).length, "path length does not grow the card at the same width");
      assert.match(narrow.find(line => line.includes("Workspace"))!, /…[\\/]gobidgroup/);
      assert.doesNotMatch(narrow.find(line => line.includes("Workspace"))!, /\x1b/, "path clipping does not leak terminal resets into plain text");
      assert.match(buildStartupRuntime({ ...data, cwd, width: 64 }, theme), /(?:…|another-folder)[\\/]gobidgroup$/);
    }
    const extended = buildTerminalStartup({ ...data, sessionLabel: "Review API", width: 200 }, theme);
    assert.ok(terminalWidth(extended[0]!) < 100, "the card does not stretch across ultrawide terminals");
    assert.match(extended.join("\n"), /Chat\s+Review API/);
  } finally { setLanguage(original); }
});

test("startup and quick actions fit all themes, languages and terminal sizes", () => {
  const original = getLanguage();
  try {
    for (const language of SUPPORTED_LANGUAGES) {
      setLanguage(language);
      for (const spec of BUILTIN_THEMES) {
        const painted = makeTheme({} as TalosUiConfig, spec);
        for (const width of [1, 2, 8, 16, 24, 28, 40, 48, 64, 80, 100, 160]) {
          const data = { model: "provider/model-日本語", effort: "xhigh", fast: true,
            cwd: "C:\\project 日本語\\folder \u{1F469}\u{200D}\u{1F4BB}\\workspace\x1b[2J", permissions: "auto",
            sessionLabel: "Review e\u0301 \u{1F469}\u{200D}\u{1F4BB}\x1b]0;hidden\x07", width };
          const lines = [...buildTerminalStartup(data, painted), buildStartupRuntime(data, painted),
            ...buildTerminalWelcome(width, painted, "Account connected · Plan free\x1b[2J").split("\n")];
          assert.ok(lines.every(line => terminalWidth(line) < width), `${language}/${spec.name}/${width}`);
          assert.doesNotMatch(lines.join("\n"), /\x1b\[2J|hidden/);
          if (width >= 64) assert.match(lines.join("\n"), /workspace/);
        }
      }
    }
  } finally { setLanguage(original); }
});

test("quick actions remain intact on narrow screens and account information is grouped below", () => {
  const original = getLanguage();
  setLanguage("en");
  try {
    const wide = buildTerminalWelcome(92, theme, "Account connected · Plan free");
    for (const match of wide.matchAll(/\/([a-z-]+)/g)) {
      assert.ok(BUILTIN_COMMANDS.some(command => command.name === match[1]), `Welcome advertises a non-canonical command: ${match[0]}`);
    }
    assert.equal(wide, "\n  /model Model  ·  /resume Recent chats  ·  /help Help\n  Account connected · Plan free\n\n");
    const narrow = buildTerminalWelcome(28, theme).split("\n").filter(Boolean);
    assert.equal(narrow.length, 3);
    assert.ok(narrow.every(line => /^  \/(model|resume|help) /.test(line)));
    assert.doesNotMatch(buildTerminalWelcome(80, theme), /Account|Plan/);
  } finally { setLanguage(original); }
});

for (const cols of [40, 64, 80, 100, 128, 180]) {
  test(`startup renders in a ${cols}-column terminal with aligned borders and an editable composer`, async t => {
    const term = new Terminal({ cols, rows: 28, scrollback: 100, allowProposedApi: true });
    t.after(() => term.dispose());
    const painted = makeTheme({} as TalosUiConfig, BUILTIN_THEMES[0]);
    const data = { model: "chatgpt/gpt-6-astra", effort: "xhigh", cwd: "C:\\Users\\l.danilov\\Desktop\\gobidgroup", permissions: "auto", width: cols };
    const header = buildTerminalStartup(data, painted);
    const log = buildTerminalWelcome(cols, painted, "Account connected · Plan free").split("\n").map((text, index) => ({ id: index + 1, text }));
    const input = new BottomInput({ promptText: () => "> ", placeholder: () => "Describe a task or type / for commands",
      composerPadding: () => true, footerLines: () => [], belowInputLines: () => [buildStartupRuntime(data, painted)],
      hint: () => "", completion: () => null, onSubmit: async () => {}, onQuit: () => {} });
    const probe = input as unknown as { cols(): number; rows(): number; layout(): { lines: string[]; cursorRow: number; cursorCol: number } };
    probe.cols = () => cols; probe.rows = () => 28;
    const layout = probe.layout();
    const renderer = new NativeScrollback();
    const output = renderer.render(log, layout, cols, 28, false, header);
    await new Promise<void>(resolve => term.write(output, resolve));
    const rows = Array.from({ length: term.buffer.active.length }, (_, i) => term.buffer.active.getLine(i)!.translateToString(true));
    assert.equal(rows.filter(row => row.includes("GobidGroup Talos")).length, 1);
    const artwork = talosArtwork(Math.min(30, cols - 12));
    const artStart = artwork.length ? header.findIndex(line => line.includes(artwork[0]!)) : -1;
    if (artwork.length) assert.ok(artStart >= 0);
    const artColumn = artStart >= 0 ? terminalWidth(header[artStart]!.slice(0, header[artStart]!.indexOf(artwork[0]!))) : 0;
    if (cols >= 80) assert.ok(header.length <= 16, "startup keeps the compact logo");
    for (const [index, artLine] of artwork.entries()) {
      const rowIndex = artStart + index;
      assert.equal(term.buffer.active.getLine(rowIndex)!.translateToString(false, artColumn, artColumn + terminalWidth(artLine)), plainText(artLine), "the compact artwork preserves every row");
      const sample = [...artLine.matchAll(/\x1b\[48;2;(\d+);(\d+);(\d+)m([^\x1b])/g)]
        .find(match => Number(match[1]) + Number(match[2]) + Number(match[3]) > 100);
      if (sample) {
        const column = artColumn + terminalWidth(artLine.slice(0, sample.index));
        const cell = term.buffer.active.getLine(rowIndex)!.getCell(column)!;
        assert.ok(cell.isBgRGB(), "artwork preserves the full RGB image, including character backgrounds");
        assert.equal(cell.getBgColor(), (Number(sample[1]) << 16) | (Number(sample[2]) << 8) | Number(sample[3]));
      }
    }
    const edges = rows.filter(row => /[╭│╰]/.test(row));
    assert.equal(edges.length, header.filter(line => /[╭│╰]/.test(plainText(line))).length);
    assert.ok(edges.every(row => terminalWidth(row) === terminalWidth(header[0]!)));
    const cursorLine = term.buffer.active.getLine(term.buffer.active.baseY + term.buffer.active.cursorY)!.translateToString(true);
    assert.match(cursorLine, /Describe a task/);
    assert.equal(term.buffer.active.cursorX, layout.cursorCol - 1);
    assert.equal(renderer.render(log, layout, cols, 28, false, header), "", "idle screen does not redraw");
  });
}
