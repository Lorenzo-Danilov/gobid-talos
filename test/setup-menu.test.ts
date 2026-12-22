import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { stdout } from "node:process";
import { needsSetup, completeSetup } from "../src/tui/setup-state.js";
import { showSetupMenu, type SetupMenuOptions } from "../src/tui/setup-menu.js";
import { modelReady, setupAccess } from "../src/tui/setup-access.js";
import { SetupScreen, type SetupChoice } from "../src/tui/setup-screen.js";
import { modelStep, permissionStep, projectFacts, readyStep, setupStarters, themeStep } from "../src/tui/setup-steps.js";
import { showWelcome, welcomeView } from "../src/tui/welcome-consent.js";
import { themePickerEntries } from "../src/tui/theme-menu.js";
import { makeTheme } from "../src/tui/branding.js";
import { DEFAULT_UI } from "../src/core/config.js";
import { BUILTIN_THEMES, GOBIDGROUP_DARK } from "../src/tui/theme.js";
import { defaultRegistry, resolveStartupModel } from "../src/providers/registry.js";
import type { Harness } from "../src/core/bootstrap.js";
import type { InputControl } from "../src/tui/repl.js";
import type { TerminalScreen } from "../src/tui/terminal-screen.js";
import { plainText, terminalWidth } from "../src/tui/terminal-text.js";
import { BottomInput } from "../src/tui/bottom-input.js";
import { getLanguage, setLanguage } from "../src/tui/i18n.js";

const entries = themePickerEntries(BUILTIN_THEMES, GOBIDGROUP_DARK);
const tick = () => new Promise<void>(resolve => setTimeout(resolve, 5));

function isolated(t: { after(fn: () => void): void }): NodeJS.ProcessEnv {
  const root = mkdtempSync(join(tmpdir(), "setup-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return { TALOS_CONFIG_DIR: root, HOME: root, CLAUDE_CONFIG_DIR: join(root, "claude"), CODEX_HOME: join(root, "codex"), PATH: "" };
}

function guide(env: NodeJS.ProcessEnv, overrides: Partial<SetupMenuOptions> = {}) {
  let screen: TerminalScreen | undefined, theme = "auto";
  const cwd = join(env["TALOS_CONFIG_DIR"]!, "project");
  mkdirSync(join(cwd, ".git"), { recursive: true });
  writeFileSync(join(cwd, "a.ts"), "");
  const harness = { env, config: { cwd, model: "anthropic/claude-sonnet-4-6", effort: "medium", permMode: "normal" }, providers: defaultRegistry({ ...env }) } as unknown as Harness;
  const close = (owner: TerminalScreen): void => { if (screen === owner) { screen = undefined; owner.dispose?.(); } };
  const controller = new AbortController();
  const pending = showSetupMenu({ harness, signal: controller.signal, theme: () => makeTheme(DEFAULT_UI, GOBIDGROUP_DARK), terminalColumns: () => 100,
    themes: { entries: () => entries, current: () => theme, spec: () => GOBIDGROUP_DARK, apply: name => { theme = name; return true; } },
    connect: async () => {}, chooseModel: async () => {}, chooseTheme: async () => true, commandAvailable: () => true,
    ctl: { write() { assert.fail("the guide must stay in its screens"); }, showScreen(next: TerminalScreen) { screen = next; }, dismissScreen: close } as unknown as InputControl,
    ...overrides });
  const wait = async (): Promise<TerminalScreen> => { for (let i = 0; i < 400 && !screen; i++) await tick(); assert.ok(screen); return screen; };
  const view = async (columns = 120, rows = 36) => plainText((await wait()).render(columns, rows).join("\n"));
  const press = async (name: string, text = "") => { const active = await wait(); if (active.key(text, { name }) === "close") close(active); };
  return { harness, pending, view, press, abort: () => controller.abort(), theme: () => theme };
}

test("setup completion persists once, preserves other fields and respects headless/host/test opt-outs", t => {
  const root = mkdtempSync(join(tmpdir(), "setup-state-")); t.after(() => rmSync(root, { recursive: true, force: true }));
  const env = { TALOS_CONFIG_DIR: root };
  assert.equal(needsSetup(env, true), true);
  assert.equal(needsSetup(env, false), false);
  for (const key of ["TALOS_NO_ONBOARDING", "TALOS_NO_GLOBAL_CONFIG"]) assert.equal(needsSetup({ ...env, [key]: "1" }, true), false);
  writeFileSync(join(root, "setup.json"), JSON.stringify({ unrelated: "preserved" }));
  assert.equal(completeSetup(env, "fixture/model"), true);
  assert.equal(needsSetup(env, true), false);
  assert.equal(JSON.parse(readFileSync(join(root, "setup.json"), "utf8")).unrelated, "preserved");
  writeFileSync(join(root, "setup.json"), "{broken");
  assert.equal(needsSetup(env, true), true);
  assert.equal(completeSetup(env, "fixture/model"), false);
  assert.equal(readFileSync(join(root, "setup.json"), "utf8"), "{broken");
});

test("the guide goes step by step, saves the choices and hands a first request to the chat", async t => {
  setLanguage("it");
  const env = { ...isolated(t), ANTHROPIC_API_KEY: "test-key" }, g = guide(env);
  t.after(g.abort);
  assert.match(await g.view(), /Scegli l'aspetto/);
  await g.press("down"); await g.press("return");
  assert.match(await g.view(), /Il modello è pronto[\s\S]*Continua con claude-sonnet-4-6/);
  assert.equal(g.theme(), "gobidgroup-white");
  await g.press("return");
  assert.match(await g.view(), /Quanta libertà dai a Talos\?/);
  assert.equal(existsSync(join(env["TALOS_CONFIG_DIR"]!, "setup.json")), false);
  await g.press("2", "2");
  assert.match(await g.view(), /Da dove cominciamo\?[\s\S]*Spiegami questo progetto/);
  await g.press("return");
  const result = await g.pending;
  assert.equal(result.completed, true);
  assert.match(result.prompt!, /^Spiegami questo progetto/);
  assert.equal(g.harness.config.permMode, "acceptEdits");
  assert.equal(needsSetup(env, true), false);
  assert.equal(JSON.parse(readFileSync(join(env["TALOS_CONFIG_DIR"]!, "config.json"), "utf8")).model, "anthropic/claude-sonnet-4-6");
});

test("without a model the guide never says ready, can go back and returns at the next start", async t => {
  setLanguage("it");
  const env = isolated(t), g = guide(env, { commandAvailable: () => false });
  t.after(g.abort);
  await g.press("return");
  assert.match(await g.view(), /Collega un modello/);
  assert.doesNotMatch(await g.view(), /collegato|pronto\b/);
  await g.press("return");
  assert.match(await g.view(), /npm install -g @anthropic-ai\/claude-code/);
  await g.press("escape");
  assert.match(await g.view(), /Scegli l'aspetto/);
  await g.press("return"); await g.view(); await g.press("end"); await g.press("return"); await g.view(); await g.press("return");
  assert.match(await g.view(), /Manca solo il modello/);
  await g.press("end"); await g.press("return");
  assert.deepEqual(await g.pending, { completed: false });
  assert.equal(needsSetup(env, true), true);
});

test("connecting an account moves straight to its model, a failed one explains itself", async t => {
  setLanguage("it");
  const env = isolated(t);
  let works = false;
  const g = guide(env, { connect: async id => {
    assert.equal(id, "openrouter");
    if (!works) return;
    const providers = defaultRegistry({ ...env, OPENROUTER_API_KEY: "test-key" });
    Object.assign(g.harness, { providers, config: { ...g.harness.config, model: resolveStartupModel(providers, g.harness.config.model).model } });
  } });
  t.after(g.abort);
  await g.press("return"); await g.view();
  await g.press("4", "4");
  assert.match(await g.view(), /OpenRouter: collegamento non completato/);
  works = true;
  await g.press("return");
  assert.match(await g.view(), /Il modello è pronto[\s\S]*› 1 {2}Continua con/);
});

test("local providers count only when they really have the model, and never win over a connected account", t => {
  const env = isolated(t), registry = defaultRegistry(env), none = new Map<string, readonly string[]>();
  assert.equal(modelReady("ollama/llama3.1", env, registry, none), false);
  assert.equal(modelReady("ollama/llama3.1", env, registry, new Map([["ollama", ["llama3.1:latest"]]])), true);
  assert.equal(setupAccess(env, registry, none, () => true).some(item => item.connected), false);
  assert.equal(setupAccess(env, registry, new Map([["ollama", ["a", "b"]]]), () => true).find(item => item.id === "local")!.connected, true);
  const cloud = defaultRegistry({ ...env, DEEPSEEK_API_KEY: "test-key" });
  assert.match(resolveStartupModel(cloud, "missing/model").model, /^deepseek\//);
});

test("every step fits any terminal and keeps the chosen row in view", () => {
  const spec = GOBIDGROUP_DARK, project = { name: "shop", empty: false, git: true };
  const env = { TALOS_CONFIG_DIR: "/nonexistent", HOME: "/nonexistent", CLAUDE_CONFIG_DIR: "/nonexistent", CODEX_HOME: "/nonexistent", PATH: "" };
  const access = setupAccess(env, defaultRegistry(env), new Map(), () => true);
  const original = getLanguage();
  try {
    for (const language of ["it", "en", "es", "de"] as const) {
      setLanguage(language);
      const views = [welcomeView(spec, false), themeStep({ spec, entries, current: "auto" }), modelStep({ spec, model: "x/y", ready: false, expanded: false, access }),
        modelStep({ spec, model: "x/y", ready: true, expanded: true, access }), permissionStep({ spec, cwd: "/very/long/".repeat(12), mode: "auto" }),
        readyStep({ spec, theme: "Auto", model: "x/y", ready: true, mode: "ok", project })];
      for (const view of views) for (const [columns, rows] of [[30, 14], [48, 18], [80, 24], [110, 30], [180, 50]] as const) for (const option of view.options) {
        const lines = new SetupScreen({ view: () => view, focus: option.key, done() {} }).render(columns, rows);
        assert.equal(lines.length, rows);
        for (const line of lines) assert.ok(terminalWidth(line) < columns, `${columns}: ${plainText(line)}`);
        assert.match(plainText(lines.join("\n")), /› \d/, `${language} ${view.title} ${columns}x${rows}`);
      }
    }
  } finally { setLanguage(original); }
});

test("terms need an explicit choice: early keys are ignored, the language changes in place and links stay visible", async () => {
  const original = getLanguage();
  setLanguage("it");
  try {
    let time = 0, choice: SetupChoice | undefined;
    const early = new SetupScreen({ view: () => welcomeView(GOBIDGROUP_DARK, false), typeAheadMs: 400, now: () => time, done: value => { choice = value; } });
    assert.equal(early.key("", { name: "return" }), undefined);
    time = 500;
    assert.equal(early.key("", { name: "return" }), "close");
    early.dispose();
    assert.deepEqual(choice, { kind: "choose", key: "accept" });
    const small = plainText(early.render(60, 16).join("\n"));
    assert.match(small, /gobidgroup\.com\/terms/); assert.match(small, /gobidgroup\.com\/privacy/);
    const changed = await showWelcome({ spec: GOBIDGROUP_DARK, returning: false }, async create => {
      const screen = create(() => {});
      screen.key("", { name: "down" }); screen.key("", { name: "right" });
      assert.match(plainText(screen.render(100, 30).join("\n")), /Welcome to Talos[\s\S]*English/);
      screen.key("", { name: "escape" }); screen.dispose?.();
    });
    assert.deepEqual(changed, { accepted: false, language: "en" });
  } finally { setLanguage(original); }
});

test("clicking a choice confirms it and the first requests match the folder", t => {
  setLanguage("it");
  let closed = false, choice: SetupChoice | undefined;
  const view = permissionStep({ spec: GOBIDGROUP_DARK, cwd: "/app", mode: "normal" });
  const screen = new SetupScreen({ view: () => view, close: () => { closed = true; screen.dispose(); }, done: value => { choice = value; } });
  const row = plainText(screen.render(100, 30).join("\n")).split("\n").findIndex(line => line.includes("Solo analisi e proposte"));
  assert.equal(screen.pointer(10, row + 1, true), true);
  assert.equal(closed, true); assert.deepEqual(choice, { kind: "choose", key: "plan" });
  const root = mkdtempSync(join(tmpdir(), "setup-project-")); t.after(() => rmSync(root, { recursive: true, force: true }));
  assert.deepEqual(setupStarters(projectFacts(root)).map(item => item.key), ["create"]);
  writeFileSync(join(root, "a.ts"), "");
  assert.deepEqual(setupStarters(projectFacts(root)).map(item => item.key), ["explain", "bugs"]);
});

test("startup UI is exclusive and does not weaken the external slash-command restriction", async t => {
  const write = stdout.write; stdout.write = (() => true) as typeof stdout.write;
  const input = new BottomInput({ promptText: () => "› ", footerLines: () => [], hint: () => "", completion: () => null,
    onSubmit: async () => assert.fail("startup UI must not call the agent"), onQuit() {} });
  const probe = input as unknown as { active: boolean; running: boolean; render(): void };
  probe.active = true; probe.render = () => {};
  t.after(() => { input.requestQuit(); stdout.write = write; });
  let finish!: () => void;
  const hold = new Promise<void>(resolve => { finish = resolve; });
  const pending = input.runStartup(async signal => { assert.equal(signal.aborted, false); await hold; });
  assert.equal(probe.running, true);
  assert.equal(input.submitExternal("/setup"), false);
  await input.runStartup(async () => assert.fail("must not start a second startup task"));
  finish(); await pending; assert.equal(probe.running, false);
});
