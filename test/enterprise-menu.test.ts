import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { stdin, stdout } from "node:process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_UI } from "../src/core/config.js";
import { IntegrationStore } from "../src/integrations/store.js";
import { makeTheme } from "../src/tui/branding.js";
import { runCliSubcommand } from "../src/tui/cli-subcommands.js";
import { builtinNames } from "../src/tui/commands.js";
import { showEnterpriseMenu, showIntegrationsMenu } from "../src/tui/enterprise-menu.js";
import type { InputControl } from "../src/tui/repl.js";
import { plainText } from "../src/tui/terminal-text.js";
import { GOBIDGROUP_DARK } from "../src/tui/theme.js";

function screen(t: TestContext) {
  const overrides: [object, string, unknown][] = [[stdin, "isTTY", true], [stdout, "isTTY", true], [stdin, "setRawMode", () => stdin], [stdin, "resume", () => stdin], [stdout, "rows", 32], [stdout, "write", () => true]];
  const saved = overrides.map(([target, key]) => Object.getOwnPropertyDescriptor(target, key));
  for (const [target, key, value] of overrides) Object.defineProperty(target, key, { configurable: true, value });
  const root = mkdtempSync(join(tmpdir(), "talos-enterprise-ui-")), controller = new AbortController();
  t.after(() => { controller.abort(); overrides.forEach(([target, key], index) => saved[index] ? Object.defineProperty(target, key, saved[index]!) : Reflect.deleteProperty(target, key)); rmSync(root, { recursive: true, force: true }); });
  let frame: string[] = [];
  const ctl = { pause() {}, resume() {}, setStatus() {}, refresh() {}, write() { assert.fail("the panel never writes into the chat"); }, setOverlay(lines: string[] | null) { if (lines) frame = lines; } } as unknown as InputControl;
  const env = { HOME: root, TALOS_CONFIG_DIR: join(root, "config"), TALOS_MANAGED_PERMISSIONS: join(root, "managed.json") };
  const press = async (key: string) => { stdin.emit("data", key); await new Promise(resolve => setTimeout(resolve, 5)); };
  return { env, press, seen: () => plainText(frame.join("\n")), opts: { env, ctl, theme: makeTheme(DEFAULT_UI, GOBIDGROUP_DARK), terminalColumns: () => 110, signal: controller.signal }, store: new IntegrationStore(env) };
}

test("/enterprise shows company rules, flows and integrations", async t => {
  const { env, opts, press, seen, store } = screen(t);
  writeFileSync(env.TALOS_MANAGED_PERMISSIONS, JSON.stringify({ deniedModels: ["vietato/*"], automationFlows: { "schede-beni": { description: "Scrive le schede", limits: { costUsd: 2 } } } }));
  store.register({ id: "schede", name: "Schede dei beni" });
  const open = showEnterpriseMenu(opts);
  await press("");
  assert.match(seen(), /Regole aziendali[\s\S]*Flussi aziendali[\s\S]*Integrazioni/);
  await press("\r"); assert.match(seen(), /vietato/); await press("\r");
  await press("\x1b[B"); await press("\r"); assert.match(seen(), /schede-beni/);
  await press("\r"); assert.match(seen(), /Spesa massima in dollari: 2/); await press("\r");
  await press("\x03"); await press("\x03"); await open;
});

test("/integrations lists the applications with their map and last run", async t => {
  const { opts, press, seen, store } = screen(t);
  store.register({ id: "schede", name: "Schede dei beni", framework: "LangGraph", nodes: [{ id: "leggi" }, { id: "scrivi", kind: "talos" }], edges: [{ from: "leggi", to: "scrivi", label: "vai", conditional: true }] });
  const run = store.startRun("schede");
  store.step("schede", run.id, { node: "leggi", state: "failed", error: "archivio spento" });
  store.endRun("schede", run.id, "failed");
  const open = showIntegrationsMenu(opts);
  await press("");
  assert.match(seen(), /Schede dei beni[\s\S]*LangGraph[\s\S]*fallito/);
  await press("\r"); assert.match(seen(), /Mappa dei passi/);
  await press("\r"); assert.match(seen(), /1\. leggi · passo · fallito[\s\S]*\?-> scrivi \(vai\)[\s\S]*2\. scrivi · Talos/); await press("\r");
  await press("\x1b[B"); await press("\r"); await press("\r"); assert.match(seen(), /archivio spento/);
  for (let count = 0; count < 4; count++) await press("\x03");
  await open;
});

test("the names are available and the command line prints the same data", async t => {
  const { env, store } = screen(t), printed: string[] = [], warned: string[] = [];
  for (const name of ["enterprise", "azienda", "integrations", "integrazioni"]) assert.ok(builtinNames().includes(name));
  store.register({ id: "schede", name: "Schede dei beni" });
  const context = { env, cwd: env.HOME, columns: 80, tr: (it: string) => it, write: (text: string) => { printed.push(text); }, warn: (text: string) => { warned.push(text); } };
  assert.equal(await runCliSubcommand(["enterprise", "show"], context), 0);
  const shown = JSON.parse(printed[0]!);
  assert.equal(shown.present, false);
  assert.equal(shown.integrations[0].id, "schede");
  assert.equal(await runCliSubcommand(["enterprise", "serve"], context), 2);
  assert.match(warned[0]!, /TALOS_BACKEND_ADMIN_TOKEN/);
  assert.equal(await runCliSubcommand(["enterprise", "altro"], context), 2);
});
