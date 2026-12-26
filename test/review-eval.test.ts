import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { compareRuns, expectedFromComments, parseFindings, scoreReview, type ReviewRun } from "../src/core/review-eval.js";
import { runCommand, type CommandRunner } from "../src/core/pr-target.js";
import { parseReviewEvalArgs, runReviewEvalCommand } from "../src/tui/review-eval-command.js";
import { buildConfig } from "../src/core/config.js";
import { tr } from "../src/tui/i18n.js";
import type { Provider } from "../src/core/types.js";

const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: "pipe" }).trim();
const comment = (commit: string, extra: object = {}) => JSON.stringify({ path: "app.ts", line: 2, start: null, commit, reply: null, side: "RIGHT", author: "reviewer", kind: "User", body: "This divides by zero", ...extra });

function mergedPullRequest(t: { after(fn: () => void): void }) {
  const root = mkdtempSync(join(tmpdir(), "review-eval-")), remote = mkdtempSync(join(tmpdir(), "review-eval-remote-"));
  t.after(() => { for (const path of [root, remote]) rmSync(path, { recursive: true, force: true }); });
  git(remote, "init", "-q", "--bare"); git(root, "init", "-q", "-b", "main"); git(root, "config", "user.email", "t@example.com"); git(root, "config", "user.name", "t");
  git(root, "remote", "add", "origin", "git@github.com:Acme/app.git"); git(root, "config", `url.${remote}.insteadOf`, "git@github.com:Acme/app.git");
  const commit = (files: Record<string, string>) => { for (const [name, text] of Object.entries(files)) writeFileSync(join(root, name), text); git(root, "add", "."); git(root, "commit", "-q", "-m", "x"); return git(root, "rev-parse", "HEAD"); };
  const base = commit({ "app.ts": "one\n", "REVIEW.md": "Old rule\n" });
  git(root, "checkout", "-q", "-b", "work");
  const reviewed = commit({ "app.ts": "one\nbuggy line\n" }), fixed = commit({ "app.ts": "one\nfixed line\n" });
  git(root, "checkout", "-q", "main"); git(root, "merge", "-q", "--no-ff", "-m", "merge", "work");
  git(root, "push", "-q", "origin", "main", "work:refs/pull/7/head");
  writeFileSync(join(root, "REVIEW.md"), "New rule\n");
  const calls: string[][] = [];
  const command: CommandRunner = async (file, args, cwd) => {
    if (file === "git") return runCommand(file, args, cwd);
    calls.push([...args]);
    if (args[0] === "api") return [comment(reviewed), comment(reviewed, { line: 3, author: "someone-bot", kind: "Bot" }), comment(fixed, { author: "writer" })].join("\n") + "\n";
    return args.at(-1) === "baseRefOid,author" ? JSON.stringify({ baseRefOid: base, author: { login: "writer" } })
      : JSON.stringify({ number: 7, title: "Change", url: "https://github.com/Acme/app/pull/7", baseRefName: "main", headRefName: "work", headRefOid: fixed });
  };
  return { root, command, calls, reviewed };
}

function run(t: { after(fn: () => void): void }, args: readonly string[], answer?: (prompt: string) => string, calls: readonly { name: string; input: object }[] = []) {
  const f = mergedPullRequest(t), lines: string[] = [], prompts: string[] = [];
  const provider: Provider = { id: "fixture", label: "fixture", models: ["m"], complete: async request => {
    const prompt = JSON.stringify(request.messages); prompts.push(prompt);
    if (calls.length && !prompt.includes("tool_result")) return { text: "", toolCalls: calls.map((call, index) => ({ type: "tool_call", id: "c" + index, ...call })), stopReason: "tool_use" } as never;
    const text = answer!(prompt); request.onDelta?.(text);
    return { text, toolCalls: [], stopReason: "end" } as never;
  } } as Provider;
  const config = buildConfig({ cwd: f.root, model: "fixture/m", env: { TALOS_CONFIG_DIR: join(f.root, ".git", "talos-config"), HOME: f.root, TALOS_NO_GLOBAL_CONFIG: "1" } });
  const done = runReviewEvalCommand(args, { cwd: f.root, env: {}, tr, write: text => { lines.push(text); }, signal: new AbortController().signal, command: f.command, base: () => ({ provider, config: { ...config, model: "m" } }) });
  return { ...f, lines, prompts, done };
}

test("human comments become expected problems at the commit that was reviewed", () => {
  const first = "a".repeat(40), second = "b".repeat(40);
  const truth = expectedFromComments([comment(first), comment(first, { line: 3 }), comment(first, { path: "b.ts", line: 9, start: 7 }), comment(second), comment(first, { reply: 1 }), comment(first, { side: "LEFT" }),
    comment(first, { kind: "Bot" }), comment(first, { author: "writer" }), comment(first, { line: null })].join("\n"), "writer");
  assert.equal(truth?.commit, first);
  assert.deepEqual(truth?.expected.map(item => [item.file, item.start, item.end]), [["app.ts", 2, 3], ["b.ts", 7, 9]]);
  assert.equal(expectedFromComments("", "writer"), undefined);
});

test("scores match file and nearby line once and unreadable answers are errors", () => {
  const expected = [{ file: "a.ts", start: 10, end: 12, comment: "" }, { file: "a.ts", start: 40, end: 40, comment: "" }];
  assert.deepEqual(scoreReview(expected, [{ file: "a.ts", line: 16, problem: "" }, { file: "a.ts", line: 11, problem: "" }, { file: "b.ts", line: 40, problem: "" }]), { found: 1, expected: 2, other: 2 });
  assert.deepEqual(parseFindings('text ```json\n[{"file":"./a.ts","line":3,"problem":"x"},{"file":"b"}]\n```'), [{ file: "a.ts", line: 3, problem: "x" }]);
  assert.throws(() => parseFindings("No problems"), /mancante/);
});

test("the outcome needs enough expected problems and ignores incomplete pairs", () => {
  const result = (number: number, before: number, after: number, expected: number): ReviewRun[] => [{ number, arm: "before", run: 1, score: { found: before, expected, other: 0 } }, { number, arm: "after", run: 1, score: { found: after, expected, other: 1 } }];
  assert.equal(compareRuns(result(1, 0, 3, 5)).outcome, "unclear");
  assert.equal(compareRuns(result(1, 4, 8, 20)).outcome, "better");
  assert.equal(compareRuns(result(1, 8, 4, 20)).outcome, "worse");
  const partial = compareRuns([...result(1, 4, 5, 20), { number: 2, arm: "before", run: 1, score: { found: 9, expected: 9, other: 0 } }, { number: 2, arm: "after", run: 1, error: "x" }]);
  assert.equal(partial.pairs, 1); assert.equal(partial.failed, 1); assert.equal(partial.before.expected, 20);
});

test("without --yes nothing is read or paid, and options are checked", async t => {
  const f = run(t, ["7", "--runs", "3"]);
  assert.equal(await f.done, 2); assert.match(f.lines[0]!, /\b6\b/); assert.equal(f.calls.length, 0); assert.equal(f.prompts.length, 0);
  for (const args of [[], ["7", "7"], ["7", "--runs", "0"], ["7", "--runs"], ["7", "--other"], ["7", "--before", "--yes"]]) assert.equal(parseReviewEvalArgs(args), undefined);
});

test("--list prepares the reviewed commit without calling the model or changing the files", async t => {
  const f = run(t, ["7", "--list", "--json"]);
  assert.equal(await f.done, 0, f.lines.join("\n"));
  const plan = JSON.parse(f.lines.join("\n")); assert.equal(plan.cases[0].commit, f.reviewed); assert.equal(plan.cases[0].expected.length, 1);
  assert.equal(f.prompts.length, 0); assert.equal(git(f.root, "branch", "--show-current"), "main"); assert.equal(git(f.root, "status", "--porcelain"), "M REVIEW.md");
});

test("the two reviews differ only by REVIEW.md and see the code before the fix", async t => {
  const f = run(t, ["7", "--yes", "--json"], prompt => prompt.includes("New rule") ? 'Found it ```json\n[{"file":"app.ts","line":2,"problem":"bug"}]\n```' : "```json\n[]\n```");
  assert.equal(await f.done, 0, f.lines.join("\n"));
  assert.equal(f.prompts.length, 2);
  assert.match(f.prompts[0]!, /Old rule/); assert.doesNotMatch(f.prompts[0]!, /New rule/);
  assert.match(f.prompts[1]!, /New rule/); assert.doesNotMatch(f.prompts[1]!, /Old rule/);
  for (const prompt of f.prompts) { assert.match(prompt, /buggy line/); assert.doesNotMatch(prompt, /fixed line|divides by zero/); }
  const report = JSON.parse(f.lines.join("\n"));
  assert.deepEqual([report.before.found, report.after.found, report.outcome], [0, 1, "unclear"]);
});

test("the reviewer reads the reviewed files, never REVIEW.md of the snapshot nor files outside", async t => {
  const outside = join(mkdtempSync(join(tmpdir(), "review-eval-outside-")), "private.txt"); writeFileSync(outside, "outside text");
  t.after(() => rmSync(outside, { force: true }));
  const f = run(t, ["7", "--yes", "--json"], () => "```json\n[]\n```", [{ name: "read_file", input: { path: "app.ts" } }, { name: "grep", input: { pattern: "buggy" } }, { name: "glob", input: { pattern: "**/*" } }, { name: "read_file", input: { path: outside } }, { name: "bash", input: { command: "echo ran" } }]);
  assert.equal(await f.done, 0, f.lines.join("\n"));
  assert.equal(f.prompts.length, 4);
  const messages = JSON.parse(f.prompts[1]!) as { content: { type: string; id?: string; output?: unknown; isError?: boolean }[] }[];
  const results = messages.flatMap(message => message.content).filter(part => part.type === "tool_result");
  const output = results.map(part => JSON.stringify(part));
  assert.equal(output.length, 5);
  assert.match(output[0]!, /buggy line/); assert.match(output[1]!, /app\.ts/); assert.match(output[2]!, /app\.ts/); assert.doesNotMatch(output[2]!, /REVIEW\.md/);
  assert.doesNotMatch(output[3]!, /outside text/); assert.doesNotMatch(output[4]!, /"ran/);
});

test("a pull request whose rules do not change is skipped", async t => {
  const f = mergedPullRequest(t), lines: string[] = [];
  git(f.root, "checkout", "-q", "--", "REVIEW.md");
  assert.equal(await runReviewEvalCommand(["7", "--yes", "--before", "HEAD"], { cwd: f.root, env: {}, tr, write: text => { lines.push(text); }, signal: new AbortController().signal, command: f.command, base: () => { throw new Error("unexpected"); } }), 1);
  assert.equal(lines.length, 2);
});
