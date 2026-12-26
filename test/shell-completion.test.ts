import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { completionSpec } from "../src/core/completion-spec.js";
import { COMPLETION_SHELLS, completionScript, runCompletionCommand } from "../src/core/shell-completion.js";
import { cliHelp } from "../src/core/cli-help.js";

const source = (file: string): string => readFileSync(resolve(import.meta.dirname, "../src", file), "utf8");
const LANGUAGES = ["it", "en", "es", "de"] as const;
const OLD_NAMES = new Set(["--mode"]);

test("every option Talos accepts is completed, and none that it does not", () => {
  const accepted = [...source("core/cli-args.ts").matchAll(/case "(--?[A-Za-z][a-z-]*)":/g)].map(match => match[1]!).filter(name => !OLD_NAMES.has(name));
  assert.ok(accepted.length > 40);
  assert.deepEqual(completionSpec().options.flatMap(option => option.names).toSorted(), accepted.toSorted());
  const taken = [...source("core/cli-args.ts").matchAll(/((?:case "--?[A-Za-z][a-z-]*":\s*)+)\{?([^]*?)break;/g)].filter(match => /require(?:Value|Positive|Amount)\(/.test(match[2]!)).flatMap(match => [...match[1]!.matchAll(/"(--?[^"]+)"/g)].map(name => name[1]!)).filter(name => !OLD_NAMES.has(name));
  assert.deepEqual(completionSpec().options.filter(option => !["none", "optional"].includes(option.value)).flatMap(option => option.names).toSorted(), taken.toSorted());
});

test("every command Talos runs is completed", () => {
  const steps = new Map(completionSpec().steps.map(step => [step.path, step]));
  const commands = source("cli.ts").split("\n").filter(line => /^ {2}if \(raw\[0\] === "/.test(line)).map(line => [...line.matchAll(/"([a-z][a-z-]*)"/g)].map(match => match[1]!));
  assert.ok(commands.length >= 8);
  for (const [first, ...others] of commands) {
    assert.ok(steps.get("")!.words.some(([name]) => name === first), first);
    for (const other of others.filter(name => !["serve", "help"].includes(name))) assert.ok(steps.get(first!)!.words.some(([name]) => name === other), `${first} ${other}`);
  }
  assert.deepEqual(steps.get("completion")!.words.map(([name]) => name), [...COMPLETION_SHELLS]);
  assert.deepEqual(steps.get("storage clean")!.words, [["--dry-run", ""]]);
  assert.deepEqual([steps.get("plugin validate")!.value, steps.get("plugin eval-report")!.value], ["folder", "file"]);
});

test("names are the same in every language, descriptions follow it", () => {
  const names = (language: typeof LANGUAGES[number]) => { const { options, steps } = completionSpec(language); return JSON.stringify([options.map(({ names, value }) => [names, value]), steps.map(({ path, words, value }) => [path, words.map(([name]) => name), value])]); };
  for (const language of LANGUAGES) {
    assert.equal(names(language), names("en"));
    for (const { about } of completionSpec(language).options) assert.ok(cliHelp(language).includes(about));
    for (const shell of COMPLETION_SHELLS) assert.ok(completionScript(shell, language).includes("--max-cost") || shell === "fish");
  }
  assert.match(completionScript("powershell", "de"), /^[\x00-\x7f]*$/);
  assert.match(completionScript("fish", "it"), /-d 'riprende l\\'ultima chat'/);
  assert.match(completionScript("zsh", "it"), /'--continue:riprende l'\\''ultima chat'/);
});

test("bash really completes commands, options, folders and files", { skip: process.platform === "win32" }, t => {
  const root = mkdtempSync(join(tmpdir(), "tab-")); t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, "cartella uno")); writeFileSync(join(root, "impostazioni.json"), "");
  const probe = `${completionScript("bash", "it")}\nCOMP_WORDS=("$@"); COMP_CWORD=$(($# - 1)); _talos; printf '%s\\n' "\${COMPREPLY[@]}"`;
  const complete = (...words: string[]): string[] => { const run = spawnSync("bash", ["--norc", "-c", probe, "bash", "talos", ...words], { cwd: root, encoding: "utf8" }); assert.equal(run.stderr, ""); return run.stdout.split("\n").filter(Boolean); };
  assert.deepEqual(complete("st"), ["stats", "storage"]);
  assert.deepEqual(complete("sto"), ["storage"]);
  assert.deepEqual(complete("storage", ""), ["clean"]);
  assert.deepEqual(complete("--work-m"), ["--work-max", "--work-minutes"]);
  assert.deepEqual(complete("--yolo", "--mod"), ["--model"]);
  assert.deepEqual(complete("-C", "cart"), ["cartella uno"]);
  assert.deepEqual(complete("-C", "imp"), []);
  assert.deepEqual(complete("--config", "imp"), ["impostazioni.json"]);
  assert.deepEqual(complete("plugin", "test", ""), ["cartella uno"]);
  assert.deepEqual(complete("--model", "--mo"), []);
  assert.deepEqual(complete("-p", "--", "--mo"), []);
  assert.deepEqual(complete("-p", "sto"), []);
});

test("the command prints the script, or says how to turn it on", () => {
  const run = (...args: string[]) => { let text = ""; const exit = runCompletionCommand(args, "en", part => { text += part; }); return { exit, text }; };
  assert.deepEqual(run("bash"), { exit: 0, text: completionScript("bash", "en") });
  assert.equal(run("pwsh").text, completionScript("powershell", "en"));
  assert.equal(run().exit, 0);
  for (const shell of COMPLETION_SHELLS) assert.match(run().text, new RegExp(`talos completion ${shell}`));
  const unknown = run("tcsh");
  assert.equal(unknown.exit, 2); assert.match(unknown.text, /^Unsupported shell: tcsh/);
  const entry = spawnSync(process.execPath, [resolve(import.meta.dirname, "../src/index.ts"), "completion", "fish"], { encoding: "utf8" });
  assert.equal(entry.status, 0); assert.match(entry.stdout, /^function __talos_at/);
});
