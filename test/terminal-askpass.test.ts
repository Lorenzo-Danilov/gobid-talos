import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { McpClient } from "../src/mcp/client.js";
import { sshAskpass } from "../src/mcp/ssh-auth.js";
import { interactiveTerminalEnv, prepareTerminalAskpass, setTerminalPromptHandler, terminalAskpassEnv, terminalInteraction } from "../src/mcp/terminal-prompt.js";

const posix = process.platform !== "win32";

test("a wrapper script that opens an SSH tunnel asks the passphrase through Talos, not the terminal", { skip: !posix }, async () => {
  const root = mkdtempSync(join(tmpdir(), "talos-askpass-")), command = join(root, "run-with-tunnel.sh");
  writeFileSync(command, `#!/bin/sh
answer=$("$SSH_ASKPASS" "Enter passphrase for key '/home/u/.ssh/id_ed25519':") || exit 3
[ "$answer" = "secret-passphrase" ] || exit 4
[ -t 0 ] && exit 5
exec node -e "require('node:readline').createInterface({input:process.stdin}).on('line',l=>{const m=JSON.parse(l);if(m.id!==undefined)process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:m.id,result:m.method==='tools/list'?{tools:[]}:{protocolVersion:'2025-06-18',capabilities:{}}})+'\\n')})"
`, { mode: 0o700 });
  const prompts: [string, boolean][] = [];
  const release = setTerminalPromptHandler(async (label, secret) => { prompts.push([label, secret]); return "secret-passphrase"; });
  const client = new McpClient({ command, args: [] }, { ...process.env }, root, "tunnel");
  try { assert.deepEqual(await client.connect(), []); } finally { client.close(); release(); }
  assert.deepEqual(prompts, [["Enter passphrase for key '/home/u/.ssh/id_ed25519':", true]]);
});

test("host key confirmations and git usernames are visible answers, passphrases stay secret", { skip: !posix }, async () => {
  const seen: boolean[] = [];
  const bridge = await sshAskpass({ prompt: async (_label, secret) => { seen.push(secret); return "yes"; } });
  try {
    for (const prompt of ["Are you sure you want to continue connecting (yes/no/[fingerprint])?", "Username for 'https://github.com': ", "Password for 'https://u@github.com': "]) {
      const run = await promisify(execFile)(bridge.env.SSH_ASKPASS!, [prompt], { env: { ...process.env, ...bridge.env }, encoding: "utf8" });
      assert.equal(run.stdout, "yes\n");
    }
  } finally { bridge.close(); }
  assert.deepEqual(seen, [false, false, true]);
  assert.equal(bridge.env.GIT_ASKPASS, bridge.env.SSH_ASKPASS);
});

test("prompts from parallel children are asked one at a time", async () => {
  let open = 0, overlap = false;
  const release = setTerminalPromptHandler(async label => { open++; overlap ||= open > 1; await new Promise(r => setTimeout(r, 20)); open--; return label; });
  try {
    const signal = new AbortController().signal;
    assert.deepEqual(await Promise.all([1, 2, 3].map(n => terminalInteraction.prompt(`p${n}`, true, signal))), ["p1", "p2", "p3"]);
  } finally { release(); }
  assert.equal(overlap, false);
});

test("the shared bridge respects a user askpass and is removed for commands that own the terminal", { skip: !posix }, async () => {
  const bridge = await prepareTerminalAskpass();
  assert.ok(bridge);
  assert.deepEqual(terminalAskpassEnv({ SSH_ASKPASS: "/usr/bin/ksshaskpass" }), {});
  const env = { PATH: "/bin", DISPLAY: ":1", ...terminalAskpassEnv({}) };
  assert.equal(env.SSH_ASKPASS_REQUIRE, "force");
  assert.equal(env.DISPLAY, ":1");
  const terminal = interactiveTerminalEnv(env);
  assert.equal(terminal.SSH_ASKPASS, undefined); assert.equal(terminal.GIT_ASKPASS, undefined); assert.equal(terminal.TALOS_SSH_TOKEN, undefined);
  assert.equal(terminal.DISPLAY, ":1"); assert.equal(terminal.PATH, "/bin");
  bridge!.close();
});
