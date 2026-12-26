import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { after, test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import type { TalosUiConfig } from "../src/core/config.js";
import { backgroundManager } from "../src/core/background.js";
import { createToolRegistry } from "../src/core/bootstrap.js";
import { TerminalManager, terminalManager } from "../src/core/interactive-terminal.js";
import { guardPermissionMode } from "../src/core/permission-policy.js";
import { permissionDecision, type PermissionRules } from "../src/core/permission-rules.js";
import { findPtyTools, ptyLaunch } from "../src/core/pty-launch.js";
import { sandboxBackend } from "../src/core/sandbox.js";
import { createToolExecutor } from "../src/core/tool-executor.js";
import type { ToolContext } from "../src/core/types.js";
import { withScreenLoan } from "../src/tui/screen-loan.js";
import { selectOption } from "../src/tui/selector.js";
import { FULL_SCREEN_MODES, lendTerminal } from "../src/tui/terminal-handover.js";
import { makeTheme } from "../src/tui/branding.js";
import { GOBIDGROUP_DARK } from "../src/tui/theme.js";

const cwd = mkdtempSync(join(tmpdir(), "talos-terminal-"));
const tools = findPtyTools(process.env);
const skip = !tools.python && "serve python3";
const baseEnv: NodeJS.ProcessEnv = { ...process.env, TALOS_NO_GLOBAL_CONFIG: "1", TALOS_CONFIG_DIR: join(cwd, "config"), TALOS_SANDBOX: "0", TALOS_TERMINAL_MAX: "16", PS1: "$ ", ENV: "" };
const NO_RULES: PermissionRules = { allow: [], ask: [], deny: [] };
let sessions = 0;

interface Setup { readonly env?: NodeJS.ProcessEnv; readonly rules?: Partial<PermissionRules>; readonly mode?: Parameters<typeof guardPermissionMode>[0]; readonly answer?: boolean; readonly handTerminal?: ToolContext["handTerminal"] }

function harness(setup: Setup = {}) {
  const sessionId = "terminal-" + ++sessions, env = { ...baseEnv, ...setup.env }, asked: { action: string; detail: string }[] = [], streamed: string[] = [];
  const ctx: ToolContext = { cwd, env, sessionId, signal: new AbortController().signal, tools: createToolRegistry(env),
    permissionDecision: call => permissionDecision({ ...NO_RULES, ...setup.rules }, call, cwd, env),
    guardToolCall: call => guardPermissionMode(setup.mode ?? "normal", call),
    confirm: async (action, detail) => { asked.push({ action, detail }); return setup.answer !== false; }, ...(setup.handTerminal ? { handTerminal: setup.handTerminal } : {}) };
  const execute = createToolExecutor(ctx, { onOutput: (_call, chunk) => { streamed.push(chunk); } });
  const run = (name: string, input: Record<string, unknown>) => execute({ type: "tool_call", id: name, name, input });
  const open = async (command: string): Promise<string> => {
    const result = await run("terminal_open", { command });
    assert.equal(result.isError, false, result.output);
    return /^shell\d+/.exec(result.output)![0];
  };
  return { sessionId, asked, streamed, run, open };
}

function processesWith(text: string): readonly string[] {
  return readdirSync("/proc").filter(name => /^\d+$/.test(name)).filter(pid => {
    try { return readFileSync(`/proc/${pid}/cmdline`, "utf8").includes(text); } catch { return false; }
  });
}

async function gone(text: string): Promise<boolean> {
  for (let attempt = 0; attempt < 60; attempt++) { if (!processesWith(text).length) return true; await delay(50); }
  return false;
}

after(async () => {
  for (let index = 1; index <= sessions; index++) await terminalManager.closeSession("terminal-" + index);
  rmSync(cwd, { recursive: true, force: true });
});

test("a real shell can be opened, used and closed without leaving processes", { skip }, async () => {
  const agent = harness(), id = await agent.open("sh"), marker = "98765.4321";
  const written = await agent.run("terminal_write", { id, text: "test -t 0 && echo vero-$((40+2)); stty size\n" });
  assert.match(written.output, /vero-42/);
  assert.match(written.output, /32 120/);
  assert.deepEqual(agent.asked.map(item => item.action), ["bash", "bash"]);
  await agent.run("terminal_write", { id, text: `(setsid sleep ${marker} &) ; sleep ${marker} &\n` });
  if (existsSync("/proc/self")) assert.ok(processesWith(marker).length >= 2);
  assert.match((await agent.run("terminal_close", { id })).output, /chiuso/);
  if (existsSync("/proc/self")) assert.ok(await gone(marker));
  assert.match((await agent.run("terminal_read", { id })).output, /non trovato/);
});

test("a program that asks questions gets its answers and its exit code is reported", { skip }, async () => {
  const agent = harness(), id = await agent.open("printf 'Nome? '; read nome; echo \"Ciao $nome\"; exit 3");
  assert.match((await agent.run("terminal_read", { id })).output, /Nome\?/);
  assert.match((await agent.run("terminal_write", { id, text: "Ada", keys: ["enter"] })).output, /chiuso, uscita 3[\s\S]*Ciao Ada/);
  assert.equal((await agent.run("terminal_write", { id, text: "x" })).isError, true);
});

test("opening follows the bash rules, the plan mode and the refusal of the person", { skip }, async () => {
  const running = terminalManager.running();
  assert.equal((await harness({ answer: false }).run("terminal_open", { command: "cat" })).isError, true);
  assert.match((await harness({ rules: { deny: ["Bash(python3 *)"] } }).run("terminal_open", { command: "python3 -q" })).output, /negata/);
  assert.match((await harness({ mode: "plan" }).run("terminal_open", { command: "cat" })).output, /Plan/);
  assert.match((await harness({ env: { TALOS_EXCLUDE_TOOLS: "bash" } }).run("terminal_open", { command: "cat" })).output, /non sono disponibili/);
  assert.equal(terminalManager.running(), running);
  assert.equal((await harness({ mode: "plan" }).run("terminal_open", { command: "pwd" })).isError, false);
  const allowed = harness({ rules: { allow: ["Bash(cat)"] } });
  await allowed.open("cat");
  assert.equal(allowed.asked.length, 0);
});

test("text typed in a shell cannot get around the bash rules", { skip }, async () => {
  const agent = harness({ rules: { deny: ["Bash(touch *)"] } }), id = await agent.open("cat");
  const write = (input: Record<string, unknown>) => agent.run("terminal_write", { id, ...input });
  assert.match((await write({ text: "touch vietato\n" })).output, /negata/);
  assert.equal((await write({ text: "tou" })).isError, false);
  assert.match((await write({ text: "ch vietato\n" })).output, /negata/);
  assert.match((await write({ keys: ["up", "enter"] })).output, /non premo Invio/);
  assert.match((await write({ text: "\x1b[A" })).output, /controllo/);
  assert.doesNotMatch((await agent.run("terminal_read", { id })).output, /vietato/);
});

test("a recalled line is shown to the person before Enter", { skip: skip || !existsSync("/bin/bash") && "serve bash" }, async () => {
  const agent = harness({ rules: { allow: ["Bash(echo *)"] } }), id = await agent.open("exec /bin/bash --norc --noprofile");
  const opened = agent.asked.length;
  await agent.run("terminal_write", { id, text: "echo uno\n" });
  assert.equal(agent.asked.length, opened);
  await agent.run("terminal_write", { id, keys: ["up"] });
  await agent.run("terminal_write", { id, keys: ["enter"] });
  assert.equal(agent.asked.length, opened + 2);
  assert.match(agent.asked.at(-1)!.detail, /Riga sullo schermo: .*echo uno/);
});

test("a terminal belongs to its conversation and their number is limited", { skip }, async () => {
  const running = terminalManager.running(), agent = harness({ env: { TALOS_TERMINAL_MAX: String(running + 1) } }), id = await agent.open("cat");
  assert.match((await agent.run("terminal_open", { command: "cat" })).output, /terminali aperti/);
  assert.match((await harness().run("terminal_read", { id })).output, /non trovato/);
  assert.match((await agent.run("bash_output", { id })).output, /terminal_read/);
  await terminalManager.closeSession(agent.sessionId);
  assert.equal(terminalManager.running(), running);
});

test("the program does not receive variables that hold secrets", { skip }, async () => {
  const agent = harness({ env: { PROVA_API_KEY: "valore-inventato", PROVA_NORMALE: "visibile" } });
  const id = await agent.open("echo \"[$PROVA_API_KEY][$PROVA_NORMALE]\"; cat");
  assert.match((await agent.run("terminal_read", { id })).output, /\[\]\[visibile\]/);
});

test("the agent never sees what the person types or reads", { skip }, async () => {
  const hidden = "Parola-Inventata-77", echoed = "Codice9-Inventato", listing: string[] = [];
  const agent = harness({ handTerminal: async ({ terminal }) => {
    const control = terminal.handToPerson({ columns: 90, rows: 20 }, data => { listing.push(data); });
    assert.throws(() => terminal.view(), /persona/);
    control.write(hidden + "\r");
    await delay(200);
    control.write(echoed + "\r");
    await delay(200);
    await control.release();
    return "returned";
  } });
  const id = await agent.open("stty -echo; printf 'Password: '; read a; stty echo; printf 'Codice: '; read b; echo privato''-letto; read c; echo \"dopo $a $b\"; cat");
  const returned = await agent.run("terminal_handover", { id, reason: "Scrivi la password" });
  assert.equal(returned.isError, false, returned.output);
  assert.match(listing.join(""), /privato-letto/);
  assert.match(returned.output, /tornato a te/);
  const later = await agent.run("terminal_write", { id, text: "\n" });
  assert.match(later.output, /dopo <segreto/);
  const history = await agent.run("terminal_read", { id, history_lines: 500 });
  const everything = JSON.stringify([returned, later, history, agent.streamed, agent.asked, backgroundManager.get(id), backgroundManager.outputEnds(id)]);
  for (const text of [hidden, echoed, "privato-letto"]) assert.equal(everything.includes(text), false, text);
});

test("a line corrected with arrows or completed with Tab stays private in the shell history", { skip: skip || !existsSync("/bin/bash") && "serve bash" }, async () => {
  const agent = harness({ handTerminal: async ({ terminal }) => {
    const control = terminal.handToPerson({ columns: 90, rows: 20 }, () => {});
    for (const key of ["echo Segr", "tisX", "\x1b[D", "\x1b[D", "\x1b[D", "\x1b[D", "\x1b[D", "e"]) { control.write(key); await delay(60); }
    control.write("\r");
    await delay(200);
    control.write("echo /etc/pass"); await delay(60);
    control.write("\t"); await delay(300);
    control.write("-inventato"); await delay(100);
    control.write("\r");
    await delay(200);
    await control.release();
    return "returned";
  } });
  const id = await agent.open("exec /bin/bash --norc --noprofile");
  await agent.run("terminal_handover", { id, reason: "prova" });
  const last = await agent.run("terminal_write", { id, keys: ["up"] });
  const previous = await agent.run("terminal_write", { id, keys: ["up"] });
  assert.match(last.output, /<segreto/);
  assert.match(previous.output, /<segreto/);
  assert.doesNotMatch(last.output + previous.output, /inventato|tisX|Seg/);
});

test("the shell history does not reveal what the person typed", { skip: skip || !existsSync("/bin/bash") && "serve bash" }, async () => {
  const agent = harness({ handTerminal: async ({ terminal }) => {
    const control = terminal.handToPerson({ columns: 90, rows: 20 }, () => {});
    control.write("export NOME=frase inventata\r");
    await delay(300);
    await control.release();
    return "returned";
  } });
  const id = await agent.open("exec /bin/bash --norc --noprofile");
  await agent.run("terminal_handover", { id, reason: "prova" });
  const recalled = await agent.run("terminal_write", { id, keys: ["up"] });
  assert.match(recalled.output, /<segreto/);
  assert.doesNotMatch(recalled.output, /inventata/);
  assert.match((await agent.run("terminal_write", { id, keys: ["enter"] })).output, /scritto dalla persona/);
  assert.doesNotMatch(JSON.stringify(agent.asked), /inventata/);
});

test("other questions wait until the person gives the screen back", async () => {
  const shown: string[] = [], ctl = { pause() {}, resume() {}, setOverlay() {}, write: (text: string) => { shown.push(text); } };
  let giveBack = (): void => {};
  const loan = withScreenLoan(ctl, new AbortController().signal, () => new Promise<void>(resolve => { giveBack = resolve; }));
  await delay(20);
  const question = selectOption({ ctl, theme: makeTheme({} as TalosUiConfig, GOBIDGROUP_DARK), terminalColumns: () => 80, title: "Posso?", options: [{ label: "Si", detail: "", value: true }] });
  await delay(120);
  assert.deepEqual(shown, []);
  giveBack();
  assert.equal(await loan, true);
  await question;
  assert.match(shown.join(""), /Posso/);
});

test("without a person the handover says so", { skip }, async () => {
  const agent = harness(), id = await agent.open("cat");
  const result = await agent.run("terminal_handover", { id, reason: "password" });
  assert.equal(result.isError, true);
  assert.match(result.output, /non c'e' una persona/);
});

test("the person uses the keyboard and gives it back with Ctrl+T", { skip }, async () => {
  const raw: boolean[] = [], seen: string[] = [];
  const input = Object.assign(new PassThrough(), { isRaw: false, setRawMode: (value: boolean) => { raw.push(value); } });
  const output = Object.assign(new PassThrough(), { columns: 70, rows: 18 });
  output.on("data", data => seen.push(String(data)));
  const agent = harness({ handTerminal: async ({ terminal }, signal) => {
    const lending = lendTerminal(terminal, "AVVISO", { input, output, modesAfter: FULL_SCREEN_MODES }, signal);
    await delay(100);
    input.write("stty size\r");
    await delay(300);
    input.write("\x14ignorato");
    await lending;
    return "returned";
  } });
  const id = await agent.open("sh"), result = await agent.run("terminal_handover", { id, reason: "prova" });
  assert.match(seen.join(""), /AVVISO[\s\S]*18 70/);
  assert.deepEqual(raw, [true, false]);
  for (const mode of ["1049", "2004"]) assert.equal(seen.join("").match(new RegExp("\\x1b\\[\\?" + mode + "[hl]", "g"))!.at(-1), "\x1b[?" + mode + "h");
  assert.doesNotMatch(result.output, /18 70|ignorato/);
  assert.match((await agent.run("terminal_write", { id, text: "stty size\n" })).output, /32 120/);
});

test("the script command works where python3 is missing", { skip: !tools.script && "serve script" }, async () => {
  const marker = "87654.321", launch = ptyLaunch({ script: tools.script! }, ["/bin/sh", "-c", `echo pronto; sleep ${marker} & exec sh`], 100, 30)!;
  const terminal = new TerminalManager().start({ command: "sh", cwd, columns: 100, rows: 30, backend: launch.backend,
    process: { command: launch.command, args: launch.args, env: { ...baseEnv, SHELL: "/bin/sh" }, extraFds: [], cleanup() {} } });
  await terminal.settle(3000, 200);
  terminal.type("stty size\r", { text: "", uncertain: false });
  await terminal.settle(2000, 200);
  assert.match(terminal.view().lines.join("\n"), /pronto[\s\S]*30 100/);
  await terminal.close();
  assert.equal(terminal.running, false);
  if (existsSync("/proc/self")) assert.ok(await gone(marker));
});

test("when the link with Talos breaks the programs close too", { skip: skip || !existsSync("/proc/self") && "serve /proc" }, async () => {
  const marker = "76543.21", launch = ptyLaunch(tools, ["/bin/sh", "-c", `sleep ${marker} & echo pronto; sleep ${marker}`], 80, 24)!;
  const { spawn } = await import("node:child_process");
  const child = spawn(launch.command, launch.args, { stdio: ["pipe", "pipe", "inherit"], detached: true });
  await new Promise(resolve => child.stdout.once("data", resolve));
  assert.ok(processesWith(marker).length >= 2);
  child.stdin.destroy();
  assert.ok(await gone(marker));
});

test("the sandbox contains the terminal", { skip: skip || !sandboxBackend(baseEnv) && "serve la sandbox" }, async () => {
  const outside = mkdtempSync(join(tmpdir(), "talos-fuori-"));
  try {
    const agent = harness({ env: { TALOS_SANDBOX: "1" } }), id = await agent.open("sh");
    const result = await agent.run("terminal_write", { id, text: `tty; echo x > ${outside}/file || echo bloccato\n` });
    assert.match(result.output, /\/dev\/(?:pts|tty)[\s\S]*\nbloccato/);
    assert.equal(existsSync(join(outside, "file")), false);
  } finally { rmSync(outside, { recursive: true, force: true }); }
});

test("Windows gets a clear answer instead of a terminal", () => {
  assert.equal(ptyLaunch(findPtyTools(process.env, "win32"), ["cmd"], 80, 24), undefined);
});
