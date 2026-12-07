import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { runTurn } from "../src/core/agent.js";
import { buildConfig } from "../src/core/config.js";
import { environmentBlock } from "../src/core/environment-block.js";
import { Session } from "../src/core/session.js";
import type { CompletionRequest, Provider } from "../src/core/types.js";
import { ToolRegistry } from "../src/tools/registry.js";

const now = new Date(2026, 10, 7, 15, 30);

test("il blocco Environment dice cartella, altre cartelle, sistema, shell e data", () => {
  const block = environmentBlock({ cwd: "/work/app", roots: ["/work/app", "/work/lib"], localShell: "/bin/sh", now });
  assert.match(block, /^# Environment$/m);
  assert.match(block, /- Working directory: \/work\/app/);
  assert.match(block, /- Other authorized folders: \/work\/lib/);
  assert.match(block, /- Default shell of the bash tool: sh/);
  assert.match(block, /- Today's date: 2026-11-07/);
});

test("con WSL o SSH il sistema e' quello del target, non del computer locale", () => {
  assert.match(environmentBlock({ cwd: "/home/u/app", target: { kind: "wsl", distro: "Ubuntu", platform: "linux" }, localShell: "cmd.exe", now }),
    /Platform: Linux \(WSL, Ubuntu\)[\s\S]*shell of the execution target/);
  assert.match(environmentBlock({ cwd: "/srv/app", target: { kind: "ssh", host: "vps", platform: "linux" }, localShell: "cmd.exe", now }),
    /Platform: linux via SSH \(vps\)/);
});

test("il system di ogni turno contiene il blocco con la cartella vera", async t => {
  const cwd = mkdtempSync(join(tmpdir(), "talos-env-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const env = { TALOS_NO_GLOBAL_CONFIG: "1", TALOS_COMPACTION: "0" } as NodeJS.ProcessEnv;
  const config = buildConfig({ cwd, env });
  let system = "";
  const provider: Provider = { id: "test", models: ["test"], complete: async (request: CompletionRequest) => {
    system = request.system; return { text: "ok", stopReason: "end", toolCalls: [] };
  } };
  await runTurn({ config, session: Session.create(config.sessionDir, "env"), tools: new ToolRegistry(), provider, env, confirm: async () => true, defaultShell: "C:/Program Files/Git/bin/bash.exe" },
    "ciao", () => {}, new AbortController().signal);
  assert.ok(system.includes(`- Working directory: ${config.cwd}`), system.slice(-400));
  assert.match(system, /- Today's date: \d{4}-\d{2}-\d{2}/);
  assert.match(system, process.platform === "win32" ? /Default shell of the bash tool: bash \(Git Bash/ : /Default shell of the bash tool: bash/);
});
