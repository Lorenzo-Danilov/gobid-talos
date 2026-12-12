import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { PassThrough } from "node:stream";
import { autoUpdateNotice, backgroundNoticeFor, checkUpdateInBackground, handleTalosUpdate, offerStartupUpdate, parseUpdateCommandArgs, pendingUpdateNotice, promptForUpdate, runAutoUpdateWorker, runTalosUpdateCommand, startupPlan, updateNotice, updatePromptText } from "../src/tui/talos-update.js";
import { takeAutoUpdateResult, writeAutoUpdateResult } from "../src/core/update-auto.js";
import { parseCliArgs } from "../src/core/cli-args.js";
import { dismissUpdate, readUpdateCheck, writeUpdateCheck, UPDATE_CHECK_INTERVAL_MS } from "../src/core/update-check.js";
import { setLanguage } from "../src/tui/i18n.js";
import type { UpdateReminder } from "../src/tui/update-reminder.js";

const update = { currentVersion: "0.1.0", version: "0.2.0", tag: "v0.2.0" };
const reminderText = (reminder: UpdateReminder | null): string => reminder ? [reminder.title, reminder.message, reminder.hint ?? ""].join(" · ") : "";

function configDir(t: TestContext): NodeJS.ProcessEnv {
  const dir = mkdtempSync(join(tmpdir(), "talos update flow "));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return { TALOS_CONFIG_DIR: dir };
}

test("the update notice names both versions and the install command in the selected language", () => {
  setLanguage("it");
  assert.match(reminderText(updateNotice(update)), /Aggiornamento disponibile · Talos 0\.1\.0 → 0\.2\.0 · .*! talos update.*prossimo avvio/);
  assert.equal(updateNotice(update).tone, "info");
  setLanguage("en");
  assert.match(reminderText(updateNotice(update)), /Update available · Talos 0\.1\.0 → 0\.2\.0 · .*! talos update.*next startup/);
  setLanguage("it");
});

test("a recent saved check answers without touching the network", async t => {
  const env = configDir(t);
  writeUpdateCheck(env, { checkedAt: 1_000, tag: "v0.2.0" });
  const result = await checkUpdateInBackground(env, { currentVersion: "0.1.0", now: () => 1_000 + UPDATE_CHECK_INTERVAL_MS - 1,
    check: async () => { throw new Error("must not check"); } });
  assert.deepEqual(result, update);
});

test("a stale or missing check refreshes the saved tag in the background", async t => {
  const env = configDir(t);
  let checks = 0;
  const result = await checkUpdateInBackground(env, { currentVersion: "0.1.0", now: () => 5_000, source: "github",
    check: async options => { checks++; assert.equal(options.source, "github"); assert.ok(options.timeoutMs! >= 2_500); return update; } });
  assert.deepEqual(result, update);
  assert.equal(checks, 1);
  assert.deepEqual(readUpdateCheck(env), { checkedAt: 5_000, tag: "v0.2.0" });
});

test("a failed background check keeps the startup quiet and the known tag", async t => {
  const env = configDir(t);
  writeUpdateCheck(env, { checkedAt: 1, tag: "v0.2.0" });
  const result = await checkUpdateInBackground(env, { currentVersion: "0.1.0", now: () => 1 + UPDATE_CHECK_INTERVAL_MS,
    check: async () => { throw new Error("offline"); } });
  assert.deepEqual(result, update);
});

test("talos update installs a newer Production tag and reports success", async () => {
  setLanguage("it");
  let output = "";
  const installed: unknown[] = [];
  const code = await runTalosUpdateCommand({}, text => { output += text; }, { currentVersion: "0.1.0", source: "github",
    check: async () => update, install: async selected => { installed.push(selected); return { ok: true }; } });
  assert.equal(code, 0);
  assert.deepEqual(installed, [update]);
  assert.match(output, /Talos aggiornato a 0\.2\.0/);
});

test("talos update without a newer tag installs nothing", async () => {
  setLanguage("it");
  let output = "";
  const code = await runTalosUpdateCommand({}, text => { output += text; }, { currentVersion: "0.2.0", source: "github",
    check: async () => null, install: async () => { throw new Error("must not install"); } });
  assert.equal(code, 0);
  assert.match(output, /0\.2\.0 e' gia' aggiornato/);
});

test("failed updates never claim success", async () => {
  setLanguage("it");
  for (const [reason, pattern] of [["build", /bun run install:cli/], ["modified", /modifiche locali/]] as const) {
    let output = "";
    const code = await runTalosUpdateCommand({}, text => { output += text; }, { currentVersion: "0.1.0", source: "github",
      check: async () => update, install: async () => ({ ok: false, reason, changed: reason === "build" }) });
    assert.equal(code, 1);
    assert.doesNotMatch(output, /Talos aggiornato a/);
    assert.match(output, pattern);
  }
});

test("the session notice appears only for a version not already offered at startup", () => {
  assert.deepEqual(backgroundNoticeFor(update, null), update);
  assert.equal(backgroundNoticeFor(update, update), null);
  assert.equal(backgroundNoticeFor(null, update), null);
  assert.deepEqual(backgroundNoticeFor({ ...update, version: "0.3.0", tag: "v0.3.0" }, update)?.tag, "v0.3.0");
});

test("the update prompt shows the version arrow and both actions in the selected language", () => {
  setLanguage("it");
  assert.match(updatePromptText(update), /0\.1\.0 → 0\.2\.0/);
  assert.match(updatePromptText(update), /Salta per ora/);
  assert.match(updatePromptText(update), /Aggiorna subito/);
  assert.match(updatePromptText(update), /3\. Salta questa versione/);
  assert.match(updatePromptText(update), /checkout git · ramo Production/);
  assert.match(updatePromptText(update), /releases\/tag\/v0\.2\.0/);
  setLanguage("en");
  assert.match(updatePromptText(update), /Skip for now/);
  assert.match(updatePromptText(update), /Update now/);
  setLanguage("it");
});

test("Enter skips; choosing update requires 2; invalid answers and EOF are handled", async () => {
  for (const [answer, expected] of [["\n", "skip"], ["1\n", "skip"], ["2\n", "update"], ["3\n", "dismiss"], ["9\n2\n", "update"], ["x\n1\n", "skip"]]) {
    const input = new PassThrough();
    const output = new PassThrough();
    output.resume();
    const pending = promptForUpdate(update, input, output);
    input.write(answer!);
    assert.equal(await pending, expected);
    input.destroy(); output.destroy();
  }
  const input = new PassThrough();
  const output = new PassThrough();
  output.resume();
  const pending = promptForUpdate(update, input, output);
  input.end();
  assert.equal(await pending, "cancel");
  output.destroy();
});

test("skip is temporary and never installs or restarts; cancelling exits", async () => {
  let prompts = 0;
  const hooks = {
    prompt: async () => { prompts++; return "skip" as const; },
    install: async () => { throw new Error("must not install"); },
    restart: async () => { throw new Error("must not restart"); },
    write: () => {},
  };
  assert.equal(await handleTalosUpdate(update, hooks), null);
  assert.equal(await handleTalosUpdate(update, hooks), null);
  assert.equal(prompts, 2);
  assert.equal(await handleTalosUpdate(update, { ...hooks, prompt: async () => "cancel" }), 130);
  const dismissed: string[] = [];
  assert.equal(await handleTalosUpdate(update, { ...hooks, prompt: async () => "dismiss", dismiss: selected => { dismissed.push(selected.tag); } }), null);
  assert.deepEqual(dismissed, ["v0.2.0"]);
});

test("a skipped version is not offered again at startup, while a newer one is", async t => {
  setLanguage("it");
  const env = configDir(t);
  writeUpdateCheck(env, { checkedAt: Date.now(), tag: "v99.0.0" });
  dismissUpdate(env, "v99.0.0");
  assert.deepEqual(readUpdateCheck(env)?.dismissed, "v99.0.0");
  const skipped = { currentVersion: "0.1.0", version: "99.0.0", tag: "v99.0.0" };
  assert.equal(await offerStartupUpdate(parseCliArgs([]), env, { isTTY: true, method: "git", policy: "notify", check: async () => skipped }), null);
  assert.equal(await pendingUpdateNotice(), null);
  const newer = { currentVersion: "0.1.0", version: "99.1.0", tag: "v99.1.0" };
  writeUpdateCheck(env, { checkedAt: Date.now(), tag: "v99.0.0", dismissed: "v99.0.0" });
  assert.equal(await offerStartupUpdate(parseCliArgs([]), env, { isTTY: true, method: "git", policy: "notify", check: async () => newer }), null);
  assert.match(reminderText(await pendingUpdateNotice()), /99\.1\.0/);
});

test("a background refresh keeps the skipped version", async t => {
  const env = configDir(t);
  writeUpdateCheck(env, { checkedAt: 1, tag: "v0.2.0", dismissed: "v0.2.0" });
  await checkUpdateInBackground(env, { currentVersion: "0.1.0", now: () => 1 + UPDATE_CHECK_INTERVAL_MS, check: async () => update });
  assert.equal(readUpdateCheck(env)?.dismissed, "v0.2.0");
});

test("successful update installs the selected version before restarting and preserves the child exit code", async () => {
  const events: string[] = [];
  const result = await handleTalosUpdate(update, {
    prompt: async () => "update",
    install: async selected => { assert.deepEqual(selected, update); events.push("install"); return { ok: true }; },
    restart: async () => { events.push("restart"); return 42; },
    write: () => {},
  });
  assert.deepEqual(events, ["install", "restart"]);
  assert.equal(result, 42);
});

test("failed startup updates never claim success or restart; incomplete builds stop before session startup", async () => {
  setLanguage("it");
  for (const changed of [false, true]) {
    let output = "";
    const result = await handleTalosUpdate(update, {
      prompt: async () => "update",
      install: async () => ({ ok: false, reason: changed ? "build" : "modified", changed }),
      restart: async () => { throw new Error("must not restart"); },
      write: text => { output += text; },
    });
    assert.equal(result, changed ? 1 : null);
    assert.doesNotMatch(output, /Talos aggiornato a/);
    assert.match(output, changed ? /bun run install:cli/ : /modifiche locali/);
  }
});

test("talos update accepts nothing, a stable version, or the internal worker flag", () => {
  assert.deepEqual(parseUpdateCommandArgs([]), { kind: "latest" });
  assert.deepEqual(parseUpdateCommandArgs(["v0.3.0"]), { kind: "target", version: "0.3.0" });
  assert.deepEqual(parseUpdateCommandArgs(["--after", "4242"]), { kind: "worker", parentPid: 4242 });
  for (const args of [["0.3.0-beta.1"], ["latest"], ["--after", "0"], ["--after", "x"], ["0.3.0", "extra"], ["--method", "npm"]]) {
    assert.deepEqual(parseUpdateCommandArgs(args), { kind: "invalid" }, args.join(" "));
  }
});

test("talos update with a version installs exactly that release without querying the latest", async () => {
  setLanguage("it");
  const installed: unknown[] = [];
  const deps = { currentVersion: "0.1.0", method: "package" as const, check: async () => { throw new Error("must not check"); },
    install: async (selected: typeof update) => { installed.push(selected); return { ok: true as const }; } };
  assert.equal(await runTalosUpdateCommand({}, () => {}, deps, ["0.3.0"]), 0);
  assert.deepEqual(installed, [{ currentVersion: "0.1.0", version: "0.3.0", tag: "v0.3.0" }]);
  assert.equal(await runTalosUpdateCommand({}, () => {}, deps, ["0.1.0"]), 0);
  assert.equal(installed.length, 1);
  let output = "";
  assert.equal(await runTalosUpdateCommand({}, text => { output += text; }, deps, ["nope"]), 2);
  assert.match(output, /talos update \[versione\]/);
  assert.equal(await runTalosUpdateCommand({}, () => {}, { ...deps, method: "native" }), 1);
});

test("the startup plan prompts only for notify on a supported install, and auto only installs packages", () => {
  assert.deepEqual(startupPlan("notify", "git", update), { policy: "notify", check: true, prompt: true });
  assert.deepEqual(startupPlan("notify", "git", null), { policy: "notify", check: true, prompt: false });
  assert.deepEqual(startupPlan("notify", "unknown", update), { policy: "notify", check: true, prompt: false });
  assert.deepEqual(startupPlan("auto", "package", update), { policy: "auto", check: true, prompt: false });
  assert.deepEqual(startupPlan("auto", "git", update), { policy: "notify", check: true, prompt: true });
  assert.deepEqual(startupPlan("disable", "package", update), { policy: "disable", check: false, prompt: false });
});

test("auto schedules the install for after quitting and the next start reports the outcome", async t => {
  setLanguage("it");
  const env = configDir(t);
  let scheduled = 0;
  const deps = { isTTY: true, method: "package" as const, policy: "auto" as const, check: async () => update, schedule: () => { scheduled++; return true; } };
  assert.equal(await offerStartupUpdate(parseCliArgs([]), env, deps), null);
  assert.equal(scheduled, 1);
  assert.match(reminderText(await pendingUpdateNotice()), /Aggiornamento pronto · Talos 0\.1\.\d+ → 0\.2\.0 · .*automaticamente quando chiudi/);
  writeAutoUpdateResult(env, { version: "0.2.0", ok: true, at: 1 });
  assert.equal(await offerStartupUpdate(parseCliArgs([]), env, { ...deps, check: async () => null }), null);
  assert.deepEqual(await pendingUpdateNotice(), autoUpdateNotice({ version: "0.2.0", ok: true, at: 1 }));
  assert.equal(autoUpdateNotice({ version: "0.2.0", ok: true, at: 1 }).tone, "success");
  const failed = autoUpdateNotice({ version: "0.2.0", ok: false, reason: "install", at: 1 });
  assert.equal(failed.tone, "warning");
  assert.match(reminderText(failed), /non riuscito.*\(install\).*! talos update/);
  assert.equal(await offerStartupUpdate(parseCliArgs([]), env, { ...deps, policy: "disable", check: async () => { throw new Error("must not check"); } }), null);
  assert.equal(await pendingUpdateNotice(), null);
});

test("installs that cannot update themselves only get a notice with the release link", async t => {
  setLanguage("it");
  const env = configDir(t);
  writeUpdateCheck(env, { checkedAt: Date.now(), tag: "v0.2.0" });
  assert.equal(await offerStartupUpdate(parseCliArgs([]), env, { isTTY: true, method: "unknown", policy: "notify", check: async () => update }), null);
  assert.match(reminderText(await pendingUpdateNotice()), /gestore usato per installarlo.*releases/);
});

test("the worker installs only after the session exits, still on auto, and records the result", async t => {
  const env = configDir(t);
  const events: string[] = [];
  const deps = { pid: 77, currentVersion: "0.1.0", method: "package" as const, policy: () => "auto" as const,
    waitForParent: async (pid: number) => { events.push("wait " + pid); return true; },
    check: async () => { events.push("check"); return update; },
    install: async () => { events.push("install"); return { ok: true as const }; } };
  assert.equal(await runAutoUpdateWorker(env, 4242, () => {}, deps), 0);
  assert.deepEqual(events, ["wait 4242", "check", "install"]);
  assert.deepEqual(takeAutoUpdateResult(env)?.version, "0.2.0");
  events.length = 0;
  assert.equal(await runAutoUpdateWorker(env, 4242, () => {}, { ...deps, policy: () => "notify" as const }), 0);
  assert.deepEqual(events, ["wait 4242"]);
  assert.equal(await runAutoUpdateWorker(env, 4242, () => {}, { ...deps, install: async () => ({ ok: false as const, reason: "install" as const, changed: true }) }), 1);
  assert.deepEqual(takeAutoUpdateResult(env)?.reason, "install");
  assert.equal(existsSync(join(env.TALOS_CONFIG_DIR!, "update-auto.lock")), false);
});
