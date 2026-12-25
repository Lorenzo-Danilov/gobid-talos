import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { defaultSessionDir } from "../src/core/env-paths.js";
import { knownProjectFolders, rememberProjectFolder } from "../src/core/project-folders.js";
import { shareableTitle } from "../src/core/session-directory.js";
import { Session } from "../src/core/session.js";
import { saveSessionUsage } from "../src/core/session-usage.js";
import { writeTrustDecision } from "../src/core/trust.js";
import { runCliSubcommand, type CliCommandContext } from "../src/tui/cli-subcommands.js";
import { sessionsTable } from "../src/tui/cli-sessions.js";
import { terminalWidth } from "../src/tui/terminal-text.js";

const SECRET = ["sk", "proj", "abcdefghijklmnopqrstuvwxyz0123456789"].join("-");

function fixture(t: { after(run: () => void): void }) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "cli-sessions-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const env = { PATH: process.env["PATH"], HOME: root, TALOS_CONFIG_DIR: join(root, "config"), TALOS_LANGUAGE: "it" };
  const folder = (name: string): string => { const path = join(root, name); mkdirSync(path); return path; };
  const chat = (cwd: string, text: string): string => {
    const dir = defaultSessionDir(cwd, env), session = Session.create(dir);
    session.append({ role: "user", content: [{ type: "text", text }] });
    rememberProjectFolder({ cwd, sessionDir: dir }, env);
    return session.id;
  };
  const run = async (cwd: string, ...argv: string[]) => {
    const out: string[] = [], errors: string[] = [];
    const context: CliCommandContext = { env, cwd, columns: 200, tr: (it, _en, values) => it.replace(/\{(\w+)\}/g, (all, key: string) => String(values?.[key] ?? all)),
      write: text => { out.push(text); }, warn: text => { errors.push(text); } };
    return { code: await runCliSubcommand(["sessions", ...argv], context), out: out.join("\n"), errors: errors.join("\n") };
  };
  return { root, env, folder, chat, run };
}

test("the JSON list has stable keys, real folders and models, newest first", async t => {
  const { env, folder, chat, run } = fixture(t);
  const first = folder("uno"), second = folder("due");
  const older = chat(first, "Prima richiesta");
  await new Promise(done => setTimeout(done, 15));
  const newer = chat(second, "Seconda richiesta");
  saveSessionUsage(defaultSessionDir(second, env), newer, { id: "u1", sessionId: newer, model: "openai/gpt-x", providerId: "openai", at: Date.now(), purpose: "context" });
  const listed = JSON.parse((await run(first, "list", "--json")).out);
  assert.deepEqual(listed.map((item: { id: string }) => item.id), [newer, older]);
  assert.deepEqual(Object.keys(listed[0]), ["id", "title", "cwd", "createdAt", "updatedAt", "model"]);
  assert.equal(listed[0].cwd, second); assert.equal(listed[0].model, "openai/gpt-x"); assert.equal(listed[1].model, null);
  assert.equal(listed[1].title, "Prima richiesta");
  assert.equal(new Date(listed[0].createdAt).toISOString(), listed[0].createdAt);
  assert.deepEqual(JSON.parse((await run(first, "list", "--json", "-C", first)).out).map((item: { id: string }) => item.id), [older]);
  assert.deepEqual(JSON.parse((await run(first, "list", "--json", "--limit", "1")).out).map((item: { id: string }) => item.id), [newer]);
});

test("secrets written in a chat title never reach the output, even when the title was cut", async t => {
  const { folder, chat, run } = fixture(t);
  const cwd = folder("progetto");
  chat(cwd, `usa la chiave ${SECRET} per provare`);
  chat(cwd, "x".repeat(80) + " " + SECRET);
  for (const flags of [["--json"], []]) assert.doesNotMatch((await run(cwd, "list", ...flags)).out, /sk-proj-abcd/);
  assert.equal(shareableTitle("a\x1b[31mb\nc"), "ab c");
});

test("the table fits the terminal and never cuts the id", async t => {
  const { root, folder, chat, run } = fixture(t);
  const cwd = folder("progetto"), id = chat(cwd, "Una richiesta piuttosto lunga da mostrare nella tabella delle chat");
  const session = { id, title: "Una richiesta piuttosto lunga da mostrare nella tabella", cwd, createdAt: null, updatedAt: new Date().toISOString(), model: "openai/gpt-x" };
  for (const width of [60, 80, 120, 180]) {
    const lines = sessionsTable([session], width, root, italian => italian);
    assert.ok(lines.some(line => line.includes(id)));
    for (const line of lines) assert.ok(terminalWidth(line) <= width, `${width}: ${line}`);
  }
  const wide = (await run(cwd, "list")).out;
  assert.match(wide, /Titolo.*Cartella.*Modello/); assert.match(wide, /~\/progetto/);
});

test("wrong options are explained and an empty archive is not an error", async t => {
  const { folder, run } = fixture(t);
  const cwd = folder("vuota");
  assert.deepEqual(await run(cwd, "list", "--json"), { code: 0, out: "[]", errors: "" });
  assert.equal((await run(cwd, "list")).out, "Nessuna chat salvata.");
  assert.equal((await run(cwd, "list", "--limit", "zero")).code, 2);
  assert.match((await run(cwd, "list", "--boh")).errors, /--boh/);
  assert.match((await run(cwd, "cancella")).errors, /cancella/);
});

test("folders are remembered in the personal settings and recovered from trusted projects", t => {
  const { env, folder, chat, root } = fixture(t);
  const cwd = folder("noto"), trusted = folder("fidato");
  chat(cwd, "ciao");
  writeTrustDecision(env, trusted, "deny");
  const folders = [...knownProjectFolders(env).values()];
  assert.ok(folders.includes(cwd)); assert.ok(folders.includes(trusted));
  assert.match(readFileSync(join(root, "config", "project-folders.json"), "utf8"), /noto/);
  rememberProjectFolder({ cwd: trusted, sessionDir: defaultSessionDir(trusted, env) }, { ...env, TALOS_NO_GLOBAL_CONFIG: "1" });
  assert.doesNotMatch(readFileSync(join(root, "config", "project-folders.json"), "utf8"), /fidato/);
});

test("the real command prints only the list, without opening the interface", t => {
  const { env, folder, chat } = fixture(t);
  const cwd = folder("vero"), id = chat(cwd, "Richiesta vera");
  const done = spawnSync(process.execPath, [resolve(import.meta.dirname, "../src/index.ts"), "sessions", "list", "--json"], { cwd, env, encoding: "utf8" });
  assert.equal(done.status, 0, done.stderr);
  assert.equal(JSON.parse(done.stdout)[0].id, id);
});

test("a reader that stops early does not cause an error", { skip: process.platform === "win32" }, () => {
  const entry = resolve(import.meta.dirname, "../src/index.ts");
  const result = spawnSync("bash", ["-c", 'set -o pipefail; "$0" "$1" schema config | true', process.execPath, entry], { encoding: "utf8", env: { ...process.env, TALOS_LANGUAGE: "it" } });
  assert.equal(result.stderr, "");
  assert.equal(result.status, 0);
});
