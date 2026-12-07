import { test } from "node:test";
import assert from "node:assert/strict";
import { stdout } from "node:process";
import { Terminal } from "@xterm/headless";
import { StorageHealth, type StorageIssue } from "../src/core/storage-health.js";
import { storageWarning } from "../src/tui/storage-warning.js";
import { BottomInput } from "../src/tui/bottom-input.js";
import { getLanguage, setLanguage, SUPPORTED_LANGUAGES } from "../src/tui/i18n.js";
import { plainText, terminalWidth } from "../src/tui/terminal-text.js";
import type { TerminalScreen } from "../src/tui/terminal-screen.js";

const issue: StorageIssue = { directory: ".", sessionId: "main", kind: "transcript", code: "ENOSPC", recovered: false };

test("warnings explain the failure in every language and fit narrow terminals", () => {
  const language = getLanguage();
  try {
    for (const locale of SUPPORTED_LANGUAGES) {
      setLanguage(locale);
      for (const code of ["ENOSPC", "EDQUOT", "EACCES", "EPERM", "EROFS", "EIO", "ENOENT", "EMFILE", "EBUSY", "UNKNOWN"]) {
        for (const width of [16, 32, 64, 80, 160]) {
          for (const recovered of [false, true]) {
            const rows = storageWarning([{ ...issue, code, recovered }], width);
            assert.ok(rows.every(row => terminalWidth(row) < width), `${locale}/${width}: ${rows.join("\n")}`);
            if (!recovered && code !== "UNKNOWN") assert.ok(rows.join("").includes(code));
          }
        }
      }
    }
    setLanguage("it");
    assert.match(storageWarning([issue], 160).join(" "), /disco pieno - ENOSPC.*potrebbero non essere salvati/);
    const priority = storageWarning([{ ...issue, kind: "usage", code: "EIO", recovered: true }, issue], 160).join(" ");
    assert.match(priority, /conversazione.*ENOSPC/);
    assert.doesNotMatch(priority, /ripreso/);
    assert.deepEqual(storageWarning([], 100), []);
  } finally { setLanguage(language); }
});

test("terminal warning appears immediately, survives panels and clears after recovery without altering the draft", async () => {
  const health = new StorageHealth(40);
  const input = new BottomInput({ promptText: () => "> ", footerLines: () => [], completion: () => null,
    warningLines: () => storageWarning(health.snapshot("."), 100), hint: () => "",
    onSubmit: async () => {}, onQuit: () => {} });
  const probe = input as unknown as { active: boolean; buffer: string; cursor: number; screen: TerminalScreen | null;
    cols(): number; rows(): number };
  const terminal = new Terminal({ cols: 100, rows: 24, allowProposedApi: true });
  let output = "";
  const originalWrite = stdout.write;
  const language = getLanguage();
  stdout.write = ((chunk: unknown) => { output += String(chunk); return true; }) as typeof stdout.write;
  const unsubscribe = health.subscribe(() => input.refresh());
  const visible = async () => {
    const bytes = output; output = "";
    await new Promise<void>(resolve => terminal.write(bytes, resolve));
    return Array.from({ length: terminal.rows }, (_, i) => terminal.buffer.active.getLine(terminal.buffer.active.viewportY + i)?.translateToString(true) ?? "").join("\n");
  };
  try {
    setLanguage("it");
    probe.active = true; probe.cols = () => 100; probe.rows = () => 24;
    probe.buffer = "bozza conservata"; probe.cursor = 5;
    input.refresh();
    assert.doesNotMatch(await visible(), /ENOSPC/);
    health.failure(issue, { code: "ENOSPC" });
    assert.match(await visible(), /disco pieno - ENOSPC/);
    let screenHeight = 0;
    probe.screen = { render: (_width, height) => { screenHeight = height; return ["SESSIONE COLLABORATORE"]; }, key: () => {}, scroll: () => {} };
    input.refresh();
    const panel = await visible();
    assert.match(panel, /SESSIONE COLLABORATORE/);
    assert.match(panel, /ENOSPC/);
    assert.ok(screenHeight < 24);
    health.write(issue, () => {});
    assert.match(await visible(), /ripreso/);
    await new Promise(resolve => setTimeout(resolve, 65));
    const recovered = await visible();
    assert.doesNotMatch(recovered, /ENOSPC|ripreso/);
    assert.equal(screenHeight, 24);
    probe.screen = null; input.refresh();
    assert.match(await visible(), /bozza conservata/);
    assert.equal(probe.buffer, "bozza conservata");
    assert.equal(probe.cursor, 5);
  } finally {
    unsubscribe(); probe.active = false;
    stdout.write = originalWrite; setLanguage(language); terminal.dispose();
  }
});
