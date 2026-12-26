import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { bootstrap } from "../src/core/bootstrap.js";
import { CliArgumentError, parseCliArgs } from "../src/core/cli-args.js";
import { Session, latestSessionId } from "../src/core/session.js";

function environment() {
  const root = mkdtempSync(join(tmpdir(), "talos-fork-")), cwd = join(root, "repo");
  mkdirSync(cwd);
  return { cwd, env: { HOME: root, TALOS_CONFIG_DIR: join(root, "config"), TALOS_WORKSPACE_SESSIONS: "0", TALOS_MODELS_DEV: "0" } as NodeJS.ProcessEnv };
}

test("--fork continues in a copy and leaves the first chat as it was", async () => {
  const { cwd, env } = environment(), first = await bootstrap({ cwd, env });
  first.session.append({ role: "user", content: [{ type: "text", text: "remember me" }] });
  const id = first.session.id, folder = first.config.sessionDir;
  await first.dispose?.();
  for (const source of [{ sessionId: id }, { continueLast: true }]) {
    const latest = latestSessionId(folder);
    const copy = await bootstrap({ cwd, env, ...source, forkSession: true });
    assert.notEqual(copy.session.id, id); assert.notEqual(copy.session.id, latest);
    assert.match(JSON.stringify(copy.session.history()), /remember me/);
    copy.session.append({ role: "user", content: [{ type: "text", text: "only in the copy" }] });
    await copy.dispose?.();
  }
  assert.doesNotMatch(JSON.stringify(Session.load(folder, id).history()), /only in the copy/);
});

test("without a chat to copy the start stops with an explanation", async () => {
  const { cwd, env } = environment();
  await assert.rejects(bootstrap({ cwd, env, continueLast: true, forkSession: true }), CliArgumentError);
  await assert.rejects(bootstrap({ cwd, env, sessionId: "missing", forkSession: true }), CliArgumentError);
  assert.throws(() => parseCliArgs(["--fork"]), CliArgumentError);
  assert.throws(() => parseCliArgs(["--fork", "--resume"]), CliArgumentError);
  assert.equal(parseCliArgs(["-c", "--fork"]).fork, true);
});
