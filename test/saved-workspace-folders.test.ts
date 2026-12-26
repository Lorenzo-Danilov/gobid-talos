import { test } from "node:test";
import assert from "node:assert/strict";
import { stdin, stdout } from "node:process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { bootstrap } from "../src/core/bootstrap.js";
import { DEFAULT_UI } from "../src/core/config.js";
import { forgetWorkspaceFolder, rememberWorkspaceFolder, savedWorkspaceFolders, withSavedFolders } from "../src/core/saved-workspace-folders.js";
import { makeTheme } from "../src/tui/branding.js";
import type { InputControl } from "../src/tui/repl.js";
import { plainText } from "../src/tui/terminal-text.js";
import { GOBIDGROUP_DARK } from "../src/tui/theme.js";
import { showWorkspaceMenu } from "../src/tui/workspace-menu.js";

function fixture(t: { after(run: () => void): void }) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "saved-folders-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const folder = (...name: string[]): string => { const path = join(root, ...name); mkdirSync(path, { recursive: true }); return path; };
  const env: NodeJS.ProcessEnv = { PATH: process.env["PATH"], HOME: root, TALOS_CONFIG_DIR: join(root, "config"), TALOS_DEFAULT_TRUST: "deny", TALOS_WORKSPACE_SESSIONS: "0",
    TALOS_COMPUTER_USE: "0", TALOS_MODELS_DEV: "0", OPENROUTER_API_KEY: "fixture" };
  const open = async (cwd: string) => { const harness = await bootstrap({ cwd, env }); t.after(() => harness.dispose?.()); return harness; };
  return { root, env, folder, open };
}

test("a remembered folder belongs to its repository only and lives in the personal settings", async t => {
  const { root, env, folder, open } = fixture(t);
  const first = folder("primo"), inner = folder("primo", "sotto"), second = folder("secondo"), shared = folder("condivisa");
  mkdirSync(join(first, ".git")); mkdirSync(join(second, ".git"));
  rememberWorkspaceFolder(inner, "../../condivisa", env);
  assert.deepEqual((await open(first)).fsRoots, [shared]);
  assert.deepEqual((await open(second)).fsRoots, []);
  assert.equal(existsSync(join(first, ".talos", "workspace-folders.json")), false);
  assert.match(readFileSync(join(root, "config", "workspace-folders.json"), "utf8"), /condivisa/);
  mkdirSync(join(second, ".talos"));
  for (const name of ["workspace-folders.json", "config.json"]) writeFileSync(join(second, ".talos", name), JSON.stringify({ projects: { [second]: [shared] }, addDirs: [shared] }));
  assert.deepEqual((await open(second)).fsRoots, []);
  assert.deepEqual(savedWorkspaceFolders(first, { ...env, TALOS_NO_GLOBAL_CONFIG: "1" }), []);
});

test("missing folders and folders replaced by a link are skipped, and can be forgotten", t => {
  const { env, folder } = fixture(t);
  const cwd = folder("progetto"), gone = folder("sparita"), swapped = folder("scambiata"), other = folder("altra");
  rememberWorkspaceFolder(cwd, gone, env); rememberWorkspaceFolder(cwd, swapped, env); rememberWorkspaceFolder(cwd, other, env);
  rmSync(gone, { recursive: true }); rmSync(swapped, { recursive: true }); symlinkSync(folder("privata"), swapped);
  assert.deepEqual(withSavedFolders(cwd, env, []), [other]);
  assert.equal(forgetWorkspaceFolder(cwd, gone, env), true); assert.equal(forgetWorkspaceFolder(cwd, gone, env), false);
  assert.deepEqual(savedWorkspaceFolders(cwd, env), [swapped, other]);
});

test("a project without git inside the home folder never shares its folders with the whole home", t => {
  const { root, env, folder } = fixture(t);
  mkdirSync(join(root, ".git"));
  const one = folder("uno"), two = folder("due"), shared = folder("condivisa");
  rememberWorkspaceFolder(one, shared, env);
  assert.deepEqual(savedWorkspaceFolders(one, env), [shared]); assert.deepEqual(savedWorkspaceFolders(two, env), []);
});

test("/add-dir --save, the panel choice and /remove-dir", async t => {
  const overrides: [object, string, unknown][] = [[stdin, "isTTY", true], [stdout, "isTTY", true], [stdin, "setRawMode", () => stdin], [stdin, "resume", () => stdin], [stdout, "rows", 40], [stdout, "write", () => true]];
  const { env, folder, open } = fixture(t);
  const cwd = folder("progetto"), first = folder("prima"), second = folder("seconda"), third = folder("terza"), harness = await open(cwd);
  const saved = overrides.map(([target, key]) => Object.getOwnPropertyDescriptor(target, key));
  for (const [target, key, value] of overrides) Object.defineProperty(target, key, { configurable: true, value });
  t.after(() => overrides.forEach(([target, key], index) => saved[index] ? Object.defineProperty(target, key, saved[index]!) : Reflect.deleteProperty(target, key)));
  let frame: string[] = [];
  const ctl = { pause() {}, resume() {}, refresh() {}, setStatus() {}, write() {}, setOverlay(lines: string[] | null) { if (lines) frame = lines; }, promptInput: async () => null } as unknown as InputControl;
  const signal = new AbortController().signal, opts = { ctl, theme: makeTheme(DEFAULT_UI, GOBIDGROUP_DARK), terminalColumns: () => 120, signal };
  const settle = async (): Promise<void> => { for (let i = 0; i < 20; i++) await new Promise(resolve => setImmediate(resolve)); };
  const answer = async (action: string, args: string, ...presses: string[]): Promise<void> => {
    const done = showWorkspaceMenu(harness, opts, action, args); done.catch(() => {}); await settle();
    for (const key of presses) { stdin.emit("data", key); await settle(); }
    await done;
  };
  await answer("add", `${first} --save`, "\x1b[B", "\r");
  assert.deepEqual(harness.fsRoots, [first]); assert.deepEqual(savedWorkspaceFolders(cwd, env), [first]);
  await answer("add", second, "\x1b[B", "\r");
  assert.match(plainText(frame.join("\n")), /Ricorda per questo progetto/);
  assert.deepEqual(harness.fsRoots, [first, second]); assert.deepEqual(savedWorkspaceFolders(cwd, env), [first]);
  await answer("add", third, "\x1b[B", "\x1b[B", "\r");
  assert.deepEqual(savedWorkspaceFolders(cwd, env), [first, third]);
  await answer("add", `--save ${second}`);
  assert.deepEqual(savedWorkspaceFolders(cwd, env), [first, third, second]);
  await assert.rejects(answer("remove", first, "\r"), /non autorizzate/);
  assert.ok(savedWorkspaceFolders(cwd, env).includes(first));
  await answer("remove", first, "\x1b[B", "\r");
  assert.deepEqual(harness.fsRoots, [second, third]); assert.deepEqual(savedWorkspaceFolders(cwd, env), [third, second]);
  await assert.rejects(answer("remove", "mai-aggiunta"), /non è fra quelle aggiunte/);
});
