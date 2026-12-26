import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { bootstrap } from "../src/core/bootstrap.js";
import { buildConfig } from "../src/core/config.js";
import { visibleUserText } from "../src/tui/session-replay.js";
import { Session } from "../src/core/session.js";
import type { AgentEvent } from "../src/core/types.js";
import {
  executeUserShell,
  formatShellMessage,
  isShellMessage,
  parseShellInput,
  runUserShell,
  shellInputOf,
} from "../src/core/user-shell.js";

test("shell: ! e > valgono solo come primo carattere", () => {
  assert.deepEqual(parseShellInput("!ls -la"), { prefix: "!", command: "ls -la" });
  assert.deepEqual(parseShellInput(">git status"), { prefix: ">", command: "git status" });
  assert.deepEqual(parseShellInput("! echo  ciao "), { prefix: "!", command: "echo  ciao" });
  assert.deepEqual(parseShellInput("! pwd"), { prefix: "!", command: "pwd" });
  assert.deepEqual(parseShellInput("> ls"), { prefix: ">", command: "ls" });
  assert.deepEqual(parseShellInput("!"), { prefix: "!", command: "" });
  assert.deepEqual(parseShellInput(">   "), { prefix: ">", command: "" });
  assert.deepEqual(parseShellInput("!! npm login"), { prefix: "!", command: "npm login", silent: true });
  assert.deepEqual(parseShellInput("!!"), { prefix: "!", command: "", silent: true });
  assert.equal(parseShellInput("  !ls"), null);
  assert.equal(parseShellInput(" >ls"), null);
  assert.equal(parseShellInput("vedi a > b"), null);
  assert.equal(parseShellInput("perche' ! non va"), null);
  assert.equal(parseShellInput(""), null);
  assert.equal(parseShellInput("/compact"), null);
  assert.deepEqual(shellInputOf([{ type: "text", text: "!pwd" }]), { prefix: "!", command: "pwd" });
  assert.equal(shellInputOf([{ type: "text", text: "!pwd" }, { type: "text", text: "altro" }]), null);
});

test("shell: esegue nella cartella, separa stdout e stderr, riporta l'uscita", async () => {
  const cwd = realpathSync(mkdtempSync(join(tmpdir(), "talos-shell-")));
  const chunks: string[] = [];
  const result = await runUserShell({
    command: "pwd; echo errore 1>&2; exit 3", cwd, signal: new AbortController().signal,
    env: { ...process.env, SHELL: "/bin/sh" }, onOutput: (chunk) => chunks.push(chunk),
  });
  assert.equal(result.stdout.trim(), cwd);
  assert.equal(result.stderr.trim(), "errore");
  assert.equal(result.exitCode, 3);
  assert.ok(chunks.join("").includes(cwd), "l'output arriva in streaming");
});

test("shell: timeout e interruzione chiudono il processo", async () => {
  const cwd = mkdtempSync(join(tmpdir(), "talos-shell-"));
  const timed = await runUserShell({ command: "sleep 5", cwd, signal: new AbortController().signal, timeoutMs: 100,
    env: { ...process.env, SHELL: "/bin/sh" } });
  assert.equal(timed.timedOut, true);
  const controller = new AbortController();
  setTimeout(() => controller.abort(), 50);
  const stopped = await runUserShell({ command: "sleep 5", cwd, signal: controller.signal, env: { ...process.env, SHELL: "/bin/sh" } });
  assert.equal(stopped.aborted, true);
  assert.ok(stopped.durationMs < 4_000);
  const detached = await runUserShell({ command: "sleep 3 & echo pronto", cwd, signal: new AbortController().signal,
    env: { ...process.env, SHELL: "/bin/sh" } });
  assert.equal(detached.stdout.trim(), "pronto");
  assert.ok(detached.durationMs < 2_500);
});

test("shell: comando e output diventano il messaggio del turno", async () => {
  const cwd = mkdtempSync(join(tmpdir(), "talos-shell-session-"));
  const env = { TALOS_NO_GLOBAL_CONFIG: "1", SHELL: "/bin/sh" } as NodeJS.ProcessEnv;
  const config = buildConfig({ cwd, env });
  const session = Session.create(config.sessionDir, "shell-session");
  const events: AgentEvent[] = [];
  const ran = await executeUserShell({ session, config, env }, "echo CONTENUTO-SHELL", (event) => events.push(event),
    new AbortController().signal);

  assert.deepEqual(events.map((event) => event.type), ["tool_call", "tool_result"]);
  assert.equal(session.history().length, 0);
  const text = ran!.message;
  assert.match(text, /<bash-input>echo CONTENUTO-SHELL<\/bash-input>/);
  assert.match(text, /<bash-stdout>CONTENUTO-SHELL<\/bash-stdout><bash-stderr><\/bash-stderr>/);

  assert.equal(visibleUserText(text), "! echo CONTENUTO-SHELL\nCONTENUTO-SHELL");

  const before = session.history().length;
  const none = await executeUserShell({ session, config, env }, "", () => {}, new AbortController().signal);
  assert.equal(none, null);
  assert.equal(session.history().length, before);
});

test("shell: output lungo paginato, errori nello stderr", () => {
  const base = { command: "cat grande", cwd: "/tmp", stderr: "", exitCode: 1, timedOut: false, aborted: false, durationMs: 5 };
  const text = formatShellMessage({ ...base, stdout: "x".repeat(20_000) });
  assert.ok(text.length < 12_000, "solo la prima pagina entra nel contesto");
  assert.match(text, /output_page id=/);
  assert.match(text, /<bash-stderr>\[uscita 1\]<\/bash-stderr>/);
});

test("shell: il messaggio del comando non e' un prompt da arricchire con riferimenti", () => {
  const base = { command: "git push origin develop", cwd: "/tmp", stdout: "", stderr: "develop -> develop", exitCode: 0, timedOut: false, aborted: false, durationMs: 5 };
  assert.equal(isShellMessage(formatShellMessage(base)), true);
  assert.equal(isShellMessage("spiega git push origin develop"), false);
});
