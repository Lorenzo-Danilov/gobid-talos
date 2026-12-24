import { test } from "node:test";
import assert from "node:assert/strict";
import { CliArgumentError, cliHelp, parseCliArgs } from "../src/core/cli-args.js";

test("setup flags require explicit noninteractive execution and reject conflicting triggers", () => {
  assert.equal(parseCliArgs(["--init-only"]).initOnly, true);
  assert.equal(parseCliArgs(["--print", "--maintenance", "check"]).setup, "maintenance");
  assert.equal(parseCliArgs(["--init", "--print", "check"]).setup, "init");
  assert.throws(() => parseCliArgs(["--init"]), /insieme a --print/);
  assert.throws(() => parseCliArgs(["--init-only", "--rpc"]), /modalità/);
  assert.throws(() => parseCliArgs(["--print", "--init", "--maintenance"]), /una sola opzione/);
});

test("cli args: print completo con prompt, vibe e liste ripetibili", () => {
  const args = parseCliArgs([
    "--print", "--model", "openrouter/x", "--cwd", "./repo",
    "--vibe", "debug", "--add-dir", "../shared", "--add-dir", "../api",
    "--prompt-template", "./p1", "--prompt-template", "./p2",
    "--exclude-tools", "bash,write_file", "correggi", "il", "bug",
  ]);
  assert.equal(args.mode, "print");
  assert.equal(args.model, "openrouter/x");
  assert.equal(args.cwd, "./repo");
  assert.equal(args.vibeMode, "classic");
  assert.deepEqual(args.addDirs, ["../shared", "../api"]);
  assert.deepEqual(args.promptTemplates, ["./p1", "./p2"]);
  assert.deepEqual(args.excludeTools, ["bash", "write_file"]);
  assert.equal(args.prompt, "correggi il bug");
});

test("cli args: --acp avvia l'Agent Client Protocol e non si combina con altre modalita'", () => {
  const args = parseCliArgs(["--acp", "--model", "anthropic/x", "--yolo"]);
  assert.equal(args.mode, "acp");
  assert.equal(args.model, "anthropic/x");
  assert.equal(args.yolo, true);
  assert.throws(() => parseCliArgs(["--acp", "--rpc"]), /non possono/);
  assert.match(cliHelp(), /--acp/);
});

test("cli args: --login apre la TUI anche quando arriva insieme a --acp", () => {
  assert.equal(parseCliArgs(["--acp", "--login"]).mode, "tui");
  assert.equal(parseCliArgs(["--login"]).mode, "tui");
  assert.equal(parseCliArgs(["--acp", "--login"]).login, true);
  assert.throws(() => parseCliArgs(["--rpc", "--login"]), /non possono/);
  assert.match(cliHelp(), /--login/);
});

test("cli args: valori mancanti producono errore d'uso", () => {
  assert.throws(() => parseCliArgs(["--model", "--json"]), CliArgumentError);
  assert.throws(() => parseCliArgs(["--vibe", "inventata"]), /profilo di lavoro sconosciuto/);
});

test("cli args: conflitti di modalita', trust e sessione sono rifiutati", () => {
  assert.throws(() => parseCliArgs(["--rpc", "--print"]), /non possono/);
  assert.throws(() => parseCliArgs(["--approve", "--no-approve"]), /si contraddicono/);
  assert.throws(() => parseCliArgs(["--continue", "--session-id", "s1"]), /non si usa insieme/);
  assert.throws(() => parseCliArgs(["--json"]), /si usa insieme/);
});

test("cli args: --session-id e --resume bloccano traversal POSIX/Windows", () => {
  assert.throws(() => parseCliArgs(["--session-id", "../../escape"]), /ID sessione non valido/u);
  assert.throws(() => parseCliArgs(["--resume", "..\\..\\escape"]), /ID sessione non valido/u);
  assert.equal(parseCliArgs(["--session-id", "s-valid_01.test"]).sessionId, "s-valid_01.test");
});

test("cli args: -- separa opzioni dal prompt", () => {
  const args = parseCliArgs(["--print", "--", "--non-e-un-flag", "test"]);
  assert.equal(args.prompt, "--non-e-un-flag test");
});

test("cli args: flag estensione conservati per il bootstrap", () => {
  const args = parseCliArgs(["--print", "--custom=3", "--toggle", "prompt"]);
  assert.deepEqual(args.extensionFlags, [
    { name: "--custom", value: "3" },
    { name: "--toggle" },
  ]);
  assert.equal(args.prompt, "prompt");
});

test("cli args: help/version bypassano vincoli operativi", () => {
  assert.equal(parseCliArgs(["--help"]).help, true);
  assert.equal(parseCliArgs(["--version"]).version, true);
  assert.match(cliHelp(), /--vibe/);
  assert.match(cliHelp(), /--yolo/);
  assert.match(cliHelp(), /--dev/);
  assert.match(cliHelp(), /--add-dir/);
});

test("cli args: --dev avvia senza accesso", () => {
  assert.equal(parseCliArgs(["--dev"]).dev, true);
  assert.equal(parseCliArgs([]).dev, false);
});

test("cli args: prompt senza --print non viene ignorato silenziosamente", () => {
  assert.throws(() => parseCliArgs(["ciao"]), /aggiungi -p/);
});
