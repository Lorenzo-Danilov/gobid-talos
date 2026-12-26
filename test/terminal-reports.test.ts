import { test } from "node:test";
import assert from "node:assert/strict";
import { ProgramStatus, programStatusSequence, programStatusWanted } from "../src/tui/program-status.js";
import { ProgramResume, resumeClear, resumeCommand, resumeReport, type ResumeContext } from "../src/core/program-resume.js";
import { holdResumeToken, resumeToken, withResumeToken } from "../src/core/resume-token.js";
import { parseCliArgs } from "../src/core/cli-args.js";
import { newSessionId } from "../src/core/session-fork.js";
import { splitTerminalReplies } from "../src/tui/term-bg.js";
import { startTerminalReports } from "../src/tui/terminal-reports.js";
import { ExtensionHost } from "../src/extensions/loader.js";
import { ToolRegistry } from "../src/tools/registry.js";

const TOKEN = "dummy-token-replace-me", PID = 74877, TIME = 1795543200;
const context: ResumeContext = { sessionId: "abc-1", cwd: "/lavoro", launchCwd: "/lavoro", roots: [], env: {}, userEnv: {} };

test("lo stato segue lavoro, attesa, fine, errore e interruzione", () => {
  const sent: string[] = [], status = new ProgramStatus(text => { sent.push(text); });
  const last = (): string => /state=([a-z:=]+?)(?::app|\x1b)/.exec(sent.at(-1)!)![1]!;
  assert.equal(last(), "idle");
  status.input({ status: "busy" }); assert.equal(last(), "working");
  status.input({ status: "waiting", waitingFor: "dialog open" }); assert.equal(last(), "working");
  status.lifecycle("PermissionRequest"); assert.equal(last(), "blocked:kind=permission");
  status.lifecycle("Answered"); status.input({ status: "busy" }); assert.equal(last(), "working");
  status.input({ status: "waiting", waitingFor: "input needed" }); assert.equal(last(), "blocked:kind=question");
  status.input({ status: "busy" }); status.lifecycle("Stop", { teammate_name: "a" });
  status.lifecycle("Stop"); status.input({ status: "idle" }); assert.equal(last(), "done");
  status.input({ status: "waiting", waitingFor: "dialog open" }); assert.equal(last(), "done");
  status.input({ status: "idle" }); const count = sent.length; status.input({ status: "idle" }); assert.equal(sent.length, count);
  status.input({ status: "busy" }); status.lifecycle("StopFailure", { failed: true }); status.input({ status: "idle" }); assert.equal(last(), "error");
  status.input({ status: "busy" }); status.lifecycle("StopFailure", { interrupted: true }); status.input({ status: "idle" }); assert.equal(last(), "idle");
  status.close(); assert.equal(sent.at(-1), "\x1b]7501;state=clear\x1b\\");
});

test("lo stato non porta testo della chat e parte se il terminale risponde", () => {
  assert.equal(programStatusSequence({ state: "blocked", kind: "question" }), "\x1b]7501;state=blocked:kind=question:app=talos\x1b\\");
  assert.equal(programStatusWanted({}, false), false);
  assert.equal(programStatusWanted({}, true), true);
  assert.equal(programStatusWanted({ TALOS_PROGRAM_STATUS: "0" }, true), false);
  assert.equal(programStatusWanted({ TALOS_PROGRAM_STATUS: "1" }, false), true);
  const replies = splitTerminalReplies("\x1b]7501;?:states=idle,working\x1b\\\x1b[?62;4cciao");
  assert.equal(replies.programStatus, true); assert.equal(replies.rest, "ciao");
  assert.equal(splitTerminalReplies("\x1b[?62;4c").programStatus, undefined);
});

test("la ripresa rispetta i valori di prova della specifica", () => {
  assert.equal(resumeReport(TOKEN, PID, TIME, ["nvim", "-S", "/home/user/.local/state/nvim/sessions/8f2c1d.vim"]),
    "\x1b]7577;pid=74877:time=1795543200:argv=bnZpbQ==,LVM=,L2hvbWUvdXNlci8ubG9jYWwvc3RhdGUvbnZpbS9zZXNzaW9ucy84ZjJjMWQudmlt:mac=9dbb99bfb856749a87563839d7ce9062818d78cf25909db93f309e0cd3b1909b\x1b\\");
  assert.ok(resumeClear(TOKEN, PID, TIME).includes(":clear=1:mac=c30603369f98fef581a4098be889175b0c74f0641e49f8b25f4326cb38f97c93"));
  assert.ok(resumeReport(TOKEN, PID, TIME, ["lazygit"], "/home/user/src/project")!.includes("mac=35cb909805c380336efd3689a125acc774a9dec8422a1d21492ebec06ca758e1"));
  assert.equal(resumeReport(TOKEN, PID, TIME, ["talos", "a\nb"]), undefined);
  assert.equal(resumeReport(TOKEN, PID, TIME, ["talos", "x".repeat(3000)]), undefined);
});

test("il comando conserva i limiti e non promuove i permessi", () => {
  assert.deepEqual(resumeCommand(context), ["talos", "--resume", "abc-1"]);
  assert.deepEqual(resumeCommand({ ...context, cwd: "/altro", roots: ["/dati con spazi"], env: { TALOS_SAFE_MODE: "1", TALOS_EXCLUDE_TOOLS: "bash,web", TALOS_LIMIT_COST: "2", TALOS_DEFAULT_TRUST: "deny", TALOS_PERM_MODE: "bypassPermissions" } }),
    ["talos", "--resume", "abc-1", "--cwd", "/altro", "--safe-mode", "--no-approve", "--max-cost", "2", "--exclude-tools", "bash", "--exclude-tools", "web", "--add-dir", "/dati con spazi"]);
  const id = newSessionId();
  const parsed = parseCliArgs(resumeCommand({ ...context, sessionId: id, cwd: "/altro", roots: ["/dati con spazi"], env: { TALOS_SAFE_MODE: "1", TALOS_NO_SKILLS: "1", TALOS_EXCLUDE_TOOLS: "bash,web", TALOS_LIMIT_COST: "2", TALOS_LIMIT_TURNS: "7",
    TALOS_LIMIT_TOKENS: "900", TALOS_DEFAULT_TRUST: "deny", TALOS_CONFIG: "/c.json", TALOS_SKILLS: "/s1,/s2", TALOS_PROMPT_TEMPLATES: "/t", TALOS_PLUGIN_DIRS: "/p" } })!.slice(1));
  assert.deepEqual([parsed.mode, parsed.sessionId, parsed.cwd, parsed.safeMode, parsed.noSkills, parsed.noApprove, parsed.yolo, parsed.maxCost, parsed.maxTurns, parsed.maxTokens, parsed.config, parsed.extensionFlags.length],
    ["tui", id, "/altro", true, true, true, false, 2, 7, 900, "/c.json", 0]);
  assert.deepEqual(parsed.excludeTools, ["bash", "web"]); assert.deepEqual(parsed.skills, ["/s1", "/s2"]);
  assert.deepEqual(parsed.promptTemplates, ["/t"]); assert.deepEqual(parsed.pluginDirs, ["/p"]);
  assert.ok(JSON.stringify(parsed).includes("/dati con spazi"));
  for (const bad of ["--yolo", "a b", "", "../x"]) assert.equal(resumeCommand({ ...context, sessionId: bad }), undefined);
  for (const name of ["TALOS_SANDBOX", "TALOS_CONFIG_DIR", "TALOS_CONFINE_FS"]) assert.equal(resumeCommand({ ...context, userEnv: { [name]: "1" } }), undefined);
  assert.equal(resumeCommand({ ...context, userEnv: { TALOS_PERM_MODE: "plan" } }), undefined);
  assert.equal(resumeCommand({ ...context, env: { TALOS_CONFIG: "--yolo" } }), undefined);
  assert.equal(resumeCommand({ ...context, launch: { pluginUrls: ["https://example.com/p"], extensionFlags: [] } }), undefined);
  assert.equal(resumeCommand({ ...context, launch: { pluginUrls: [], extensionFlags: [{ name: "--chiave", value: "privata" }] } }), undefined);
});

test("la ripresa parte solo quando cambia e si cancella all'uscita", () => {
  const sent: string[] = [];
  let argv: readonly string[] | undefined;
  const resume = new ProgramResume({ token: TOKEN, pid: PID, now: () => TIME * 1000, write: text => { sent.push(text); }, command: () => argv && { argv, cwd: "/lavoro" } });
  resume.update(); assert.equal(sent.length, 0);
  argv = ["talos", "--resume", "a"]; resume.update(); resume.update(); assert.equal(sent.length, 1);
  assert.ok(!sent[0]!.includes(TOKEN));
  argv = ["talos", "--resume", "b"]; resume.update(); assert.equal(sent.length, 2);
  resume.close(); assert.match(sent[2]!, /:clear=1:/);
  const silent = new ProgramResume({ token: undefined, write: text => { sent.push(text); }, command: () => ({ argv: ["talos"], cwd: "/" }) });
  silent.update(); silent.close(); assert.equal(sent.length, 3);
});

test("il codice del terminale non resta nell'ambiente", () => {
  const env: NodeJS.ProcessEnv = { OSC7577_TOKEN: TOKEN, ALTRO: "1" };
  holdResumeToken(env);
  assert.deepEqual(env, { ALTRO: "1" }); assert.equal(resumeToken(), TOKEN);
  assert.equal(withResumeToken({})["OSC7577_TOKEN"], TOKEN);
  holdResumeToken({ OSC7577_TOKEN: "corto" }); assert.equal(resumeToken(), undefined);
});

test("collega eventi della chat, stato e ripresa", async () => {
  const sent: string[] = [], host = new ExtensionHost(new ToolRegistry(), process.cwd());
  const harness = { host, env: {}, fsRoots: [], config: { cwd: "/lavoro", permMode: "default" }, session: { id: "s1", head: undefined as unknown } };
  const reports = await startTerminalReports({ harness, answered: true, token: TOKEN, launchCwd: "/lavoro", userEnv: {}, write: text => { sent.push(text); } });
  reports.state({ status: "busy" });
  harness.session.head = "m1"; reports.rendered();
  assert.match(sent.at(-1)!, /^\x1b\]7577;/);
  reports.state({ status: "waiting", waitingFor: "dialog open" });
  await host.emit("lifecycle", { event: "PermissionRequest", data: {} } as never);
  assert.match(sent.at(-1)!, /state=blocked:kind=permission/);
  reports.close();
  assert.match(sent.at(-2)!, /state=clear/); assert.match(sent.at(-1)!, /clear=1/);
});
