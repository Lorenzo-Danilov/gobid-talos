import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import type { ChildProcess } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AwakeLock, awakeCommand } from "../src/core/keep-awake.js";
import { KEEP_AWAKE, switchEnabled } from "../src/core/saved-switch.js";
import { branchPullRequest, githubForge, parsePullRequest, PullRequestError, type RunForge } from "../src/core/pull-requests.js";
import { saveGlobalSettings } from "../src/core/settings.js";
import { BottomInput } from "../src/tui/bottom-input.js";
import { searchChat, showChatSearch } from "../src/tui/chat-search.js";
import { pullRequestPanel, pullRequestSummary } from "../src/tui/pull-request-panel.js";
import type { InputControl } from "../src/tui/repl.js";
import type { MenuFrame } from "../src/tui/menu-dialogs.js";

const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
const frame = { signal: new AbortController().signal } as unknown as MenuFrame;
function chat(t: TestContext) {
  const input = new BottomInput({ promptText: () => ">", footerLines: () => [], completion: () => null, hint: () => "", onSubmit: async () => {}, onQuit: () => {} });
  const probe = input as unknown as { render(): void; active: boolean; scrollOffset: number; scrollAnchor?: { id: number } }; probe.render = () => {}; probe.active = true;
  t.after(() => { probe.active = false; input.setStatus(null); });
  return { input, probe };
}

test("search finds accents and styles, newest first, and moves the chat there", t => {
  const { input, probe } = chat(t);
  input.write("prima riga: città\n\x1b[31mseconda\x1b[0m riga\nultima CITTA\n");
  const matches = searchChat(input.searchableLines(), "citta");
  assert.deepEqual(matches.map(match => match.text), ["ultima CITTA", "prima riga: città"]);
  assert.equal(searchChat(input.searchableLines(), "seconda riga").length, 1);
  assert.deepEqual(searchChat(input.searchableLines(), "  "), []);
  assert.equal(input.showLineInChat(matches[1]!.id), true);
  assert.equal(probe.scrollAnchor?.id, matches[1]!.id); assert.ok(probe.scrollOffset > 0);
  assert.equal(input.showLineInChat(-1), false);
});

test("closing the search box does nothing", async () => {
  let asked = 0;
  await showChatSearch({ promptInput: async () => { asked++; return null; }, searchableLines: () => { throw new Error("not needed"); }, showLineInChat: () => true } as unknown as InputControl, frame);
  assert.equal(asked, 1);
});

test("the computer stays awake only when chosen, once for all the work and until it ends", async t => {
  const root = mkdtempSync(join(tmpdir(), "keep-awake-")), env = { TALOS_CONFIG_DIR: root }; t.after(() => rmSync(root, { recursive: true, force: true }));
  let started = 0, stopped = 0;
  const lock = new AwakeLock(async () => { started++; return { stdin: { end() {} }, kill() { stopped++; } } as unknown as ChildProcess; }, 5);
  lock.hold(env)(); await pause(15); assert.equal(started, 0);
  assert.equal(saveGlobalSettings(env, { keepAwake: true }), true); assert.equal(switchEnabled(env, KEEP_AWAKE), true); assert.equal(switchEnabled({ ...env, TALOS_KEEP_AWAKE: "0" }, KEEP_AWAKE), false);
  lock.hold(env)(); await pause(15); assert.equal(started, 0);
  const first = lock.hold(env), second = lock.hold(env); await pause(20); assert.equal(started, 1);
  first(); first(); assert.equal(stopped, 0); second(); assert.equal(stopped, 1);
  assert.equal(awakeCommand("darwin")?.command, "caffeinate"); assert.equal(awakeCommand("linux")?.command, "systemd-inhibit"); assert.equal(awakeCommand("linux", "/mnt/c/powershell.exe")?.command, "/mnt/c/powershell.exe");
  assert.equal(awakeCommand("aix"), undefined);
});

const RAW = { number: 12, title: "Fix", url: "https://github.com/a/b/pull/12", state: "OPEN", isDraft: false, reviewDecision: "CHANGES_REQUESTED", mergeable: "CONFLICTING", headRefName: "fix", baseRefName: "main", additions: 3, deletions: 1, changedFiles: 2,
  statusCheckRollup: [{ name: "lint", workflowName: "CI", status: "COMPLETED", conclusion: "FAILURE" }, { name: "lint", workflowName: "CI", status: "COMPLETED", conclusion: "SUCCESS" }, { name: "test", status: "COMPLETED", conclusion: "FAILURE", detailsUrl: "https://ci/1" }, { name: "build", status: "IN_PROGRESS", conclusion: "" }, { context: "deploy", state: "PENDING" }, { name: "docs", status: "COMPLETED", conclusion: "SKIPPED" }] };

test("checks keep only their latest outcome", () => {
  const pull = parsePullRequest(RAW);
  assert.deepEqual(pull.checks.map(check => [check.name, check.state]), [["lint", "passed"], ["test", "failed"], ["build", "running"], ["deploy", "running"], ["docs", "skipped"]]);
  assert.match(pullRequestSummary(pull), /1 /);
});

test("the panel hands failed checks to Talos and explains what is missing", async () => {
  const run: RunForge = async args => JSON.stringify(args[1] === "view" ? RAW : [RAW, { ...RAW, number: 13, title: "Other" }]);
  const seen: string[][] = [];
  const pick = (match: RegExp) => (async (options: { options: { label: string; value: unknown }[] }) => { seen.push(options.options.map(option => option.label)); return options.options.find(option => match.test(option.label)); }) as never;
  const prompt = await pullRequestPanel("/x", frame, githubForge(run), pick(/non superati|failed checks/));
  assert.match(prompt ?? "", /#12.*test/); assert.ok(seen[0]!.some(label => label.startsWith("#13"))); assert.ok(!seen[0]!.some(label => label.startsWith("#12")));
  assert.equal(await branchPullRequest("/x", frame.signal!, async () => { throw new PullRequestError("none", "no pull requests found"); }), undefined);
  let message = "";
  await pullRequestPanel("/x", frame, githubForge(async () => { throw new PullRequestError("signed-out", ""); }), (async (options: { options: { detail: string }[] }) => { message = options.options[0]!.detail; return undefined; }) as never);
  assert.match(message, /gh auth login/);
});
