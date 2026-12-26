import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { stdout } from "node:process";
import { buildConfig } from "../src/core/config.js";
import { chatWidthChoices, limitedWidth, parseChatWidth } from "../src/core/chat-width.js";
import { registerCoreConfiguration } from "../src/core/configuration-rows.js";
import { ConfigurationRegistry } from "../src/extensions/configuration.js";
import { MiddlewareRegistry } from "../src/extensions/middleware.js";
import { BottomInput } from "../src/tui/bottom-input.js";
import { plainText, terminalWidth } from "../src/tui/terminal-text.js";

test("legge la larghezza e tiene un minimo", () => {
  assert.equal(parseChatWidth("100"), 100); assert.equal(parseChatWidth(5), 40);
  assert.equal(parseChatWidth("auto"), 0); assert.equal(parseChatWidth("largo"), undefined);
  assert.equal(limitedWidth(200, 100), 100); assert.equal(limitedWidth(80, 100), 80); assert.equal(limitedWidth(200, 0), 200);
  assert.ok(chatWidthChoices(110).includes("110"));
});

test("/config salva la larghezza e la variabile la blocca", async () => {
  const env: NodeJS.ProcessEnv = { TALOS_CONFIG_DIR: mkdtempSync(join(tmpdir(), "talos-width-")) };
  let config = buildConfig({ cwd: process.cwd(), env });
  const registry = new ConfigurationRegistry(new MiddlewareRegistry());
  registerCoreConfiguration(registry, { get: () => config, set: next => { config = next; }, model: () => {}, providers: () => ({}) as never, env });
  const options = { signal: new AbortController().signal, origin: { kind: "composer" }, confirm: async () => true };
  await registry.set({ key: "chatWidth", value: "120" }, options);
  assert.equal(config.ui.maxWidth, 120);
  assert.equal(JSON.parse(readFileSync(join(env["TALOS_CONFIG_DIR"]!, "config.json"), "utf8")).ui.maxWidth, 120);
  assert.equal(buildConfig({ cwd: process.cwd(), env }).ui.maxWidth, 120);
  assert.equal(buildConfig({ cwd: process.cwd(), env: { ...env, TALOS_MAX_WIDTH: "90" } }).ui.maxWidth, 90);
  env["TALOS_MAX_WIDTH"] = "90";
  await assert.rejects(registry.set({ key: "chatWidth", value: "80" }, options), /bloccata/);
});

test("schermo largo: testo entro il limite, barra laterale, collegamenti e clic allineati", () => {
  const columns = Object.getOwnPropertyDescriptor(stdout, "columns"), rows = Object.getOwnPropertyDescriptor(stdout, "rows"), write = stdout.write;
  Object.defineProperty(stdout, "columns", { value: 200, configurable: true }); Object.defineProperty(stdout, "rows", { value: 30, configurable: true });
  stdout.write = (() => true) as typeof stdout.write;
  try {
    let limit = 80, sidebar = false;
    const input = new BottomInput({ promptText: () => ">", footerLines: () => [], completion: () => null, hint: () => "", onSubmit: async () => {}, onQuit: () => {},
      maxWidth: () => limit, taskSidebar: () => sidebar ? ["BARRA", ...Array.from({ length: 60 }, (_, index) => "voce " + index)] : [] });
    const probe = input as unknown as { active: boolean; alternateScreen: boolean; render(force?: boolean): void; paintedRows: readonly string[]; sidebarScroll: number;
      linkButtons: readonly { row: number; start: number; end: number; href: string }[]; textSelection: { active: boolean; text(): string }; onMouse(button: number, x: number, y: number, press: boolean): void };
    probe.active = true; probe.alternateScreen = true;
    input.write("\n" + "parola ".repeat(60).trim() + "\n\x1b]8;;https://example.com/\x1b\\[ apri ]\x1b]8;;\x1b\\\n");
    probe.render(true);
    assert.equal(input.conversationWidth(), 80);
    assert.ok(probe.paintedRows.every(row => terminalWidth(row) <= 80));
    assert.equal(probe.paintedRows.map(plainText).join(" ").match(/parola/g)?.length, 60);
    const link = probe.linkButtons.find(item => item.href.startsWith("https://example.com"))!;
    assert.equal(plainText(probe.paintedRows[link.row - 1]!).slice(link.start - 1, link.end).includes("apri"), true);
    sidebar = true; probe.render(true);
    assert.equal(input.conversationWidth(), 80);
    const bar = plainText(probe.paintedRows[2]!).indexOf("│");
    assert.equal(bar, 150);
    limit = 0; probe.render(true);
    assert.equal(input.conversationWidth(), 150);
    assert.ok(probe.paintedRows.some(row => /(?:parola ?){15}/.test(plainText(row).slice(0, 150))));
  } finally {
    stdout.write = write;
    if (columns) Object.defineProperty(stdout, "columns", columns); else delete (stdout as { columns?: number }).columns;
    if (rows) Object.defineProperty(stdout, "rows", rows); else delete (stdout as { rows?: number }).rows;
  }
});
