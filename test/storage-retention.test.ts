import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { bootstrap } from "../src/core/bootstrap.js";
import { defaultSessionDir } from "../src/core/env-paths.js";
import { Session } from "../src/core/session.js";
import { cleanSessionStorage, protectSessionStorage, storageRetentionPolicy } from "../src/core/storage-retention.js";

const DAY = 86_400_000;
function fixture(t: test.TestContext) {
  const root = mkdtempSync(join(tmpdir(), "talos-retention-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const cwd = join(root, "workspace");
  mkdirSync(cwd);
  const env = { HOME: root, USERPROFILE: root, TALOS_CONFIG_DIR: join(root, ".talos"),
    TALOS_NO_GLOBAL_CONFIG: "1", TALOS_NO_SKILLS: "1", TALOS_DEFAULT_TRUST: "deny", TALOS_WORKSPACE_SESSIONS: "0" };
  const store = defaultSessionDir(cwd, env);
  const now = Date.now();
  const file = (path: string, days: number, content = "0123456789") => {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content);
    const at = new Date(now - days * DAY);
    utimesSync(path, at, at);
    return path;
  };
  const group = (id: string, days: number, dir = store) => [
    file(join(dir, `${id}.jsonl`), days), file(join(dir, "tool-outputs", id, "tr1.txt"), days),
    file(join(dir, "timing", `${id}.jsonl`), days), file(join(dir, "context-fabric", `${id}.json`), days),
  ];
  return { root, cwd, env, store, now, file, group };
}

test("retention: defaults and bounded policy overrides", () => {
  const none = { TALOS_NO_GLOBAL_CONFIG: "1" };
  assert.deepEqual(storageRetentionPolicy(none), { days: 30, maxBytes: 2_048 * 1_048_576 });
  assert.deepEqual(storageRetentionPolicy({ ...none, TALOS_RETENTION_DAYS: "0", TALOS_STORAGE_MAX_MB: "1024" }), { days: 0, maxBytes: 1_024 * 1_048_576 });
  assert.equal(storageRetentionPolicy({ ...none, TALOS_RETENTION_DAYS: "-1" }).days, 30);
});

test("retention: cleanupPeriodDays nel config globale, la variabile d'ambiente vince", () => {
  const home = mkdtempSync(join(tmpdir(), "talos-retention-config-"));
  const env = { TALOS_CONFIG_DIR: home };
  writeFileSync(join(home, "config.json"), JSON.stringify({ cleanupPeriodDays: 7 }));
  assert.equal(storageRetentionPolicy(env).days, 7);
  assert.equal(storageRetentionPolicy({ ...env, TALOS_RETENTION_DAYS: "45" }).days, 45);
  writeFileSync(join(home, "config.json"), JSON.stringify({ cleanupPeriodDays: "tanti" }));
  assert.equal(storageRetentionPolicy(env).days, 30);
});

test("retention: nel nuovo layout <id>.jsonl e <id>/ sono una sola conversazione; progetti vuoti rimossi", t => {
  const f = fixture(t);
  const old = [
    f.file(join(f.store, "s-nuova.jsonl"), 40),
    f.file(join(f.store, "s-nuova", "tool-outputs", "tr1.txt"), 40),
    f.file(join(f.store, "s-nuova", "attachments", "a.json"), 40),
    f.file(join(f.store, "s-vecchia.rooms.jsonl.attachments", "b.json"), 40),
    f.file(join(f.store, "s-vecchia.jsonl"), 40),
  ];
  f.file(join(f.store, ".context-frames.jsonl"), 40, "{}");
  const project = dirname(f.store);
  const at = new Date(f.now - 40 * DAY);
  utimesSync(f.store, at, at);
  utimesSync(project, at, at);
  const live = defaultSessionDir(join(f.root, "live"), f.env);
  mkdirSync(live, { recursive: true });
  utimesSync(live, at, at);
  utimesSync(dirname(live), at, at);
  const release = protectSessionStorage(live, ["s-appena-creata"], f.env);
  try {
    const report = cleanSessionStorage(f.env, { force: true, now: f.now })!;
    assert.equal(report.removedGroups, 2);
    old.forEach(path => assert.equal(existsSync(path), false));
    assert.equal(existsSync(project), false, "la cartella progetto rimasta vuota sparisce");
    assert.equal(existsSync(live), true);
  } finally { release(); }
});

test("retention: expired conversations are removed together with artifacts; recent history and import marker survive", t => {
  const f = fixture(t);
  const old = f.group("s-old", 100);
  const recent = f.group("s-recent", 10);
  const marker = f.file(join(f.store, ".legacy-import.json"), 100, "{}");
  const profile = f.file(join(f.store, "user-profile.json"), 100, "{}");
  const report = cleanSessionStorage(f.env, { now: f.now, force: true })!;
  assert.equal(report.removedGroups, 1);
  assert.equal(report.removedFiles, 4);
  old.forEach(path => assert.equal(existsSync(path), false));
  recent.forEach(path => assert.equal(existsSync(path), true));
  assert.equal(existsSync(marker), true, "old archives must not be imported again after eviction");
  assert.equal(existsSync(profile), true, "user preferences are not expiring session history");
});

test("retention: the size budget applies across projects, oldest inactive session first", t => {
  const f = fixture(t);
  const oldest = f.group("s-old", 20);
  const other = defaultSessionDir(join(f.root, "another-workspace"), f.env);
  const middle = f.group("s-middle", 10, other);
  const newest = f.group("s-new", 2);
  const env = { ...f.env, TALOS_RETENTION_DAYS: "0", TALOS_STORAGE_MAX_MB: String(80 / 1_048_576) };
  const report = cleanSessionStorage(env, { force: true, now: f.now })!;
  assert.equal(report.beforeBytes, 120);
  assert.equal(report.afterBytes, 80);
  assert.equal(report.overBudget, false);
  oldest.forEach(path => assert.equal(existsSync(path), false));
  [...middle, ...newest].forEach(path => assert.equal(existsSync(path), true));
});

test("retention: active sessions and shared scopes are protected independently of the workspace bus", t => {
  const f = fixture(t);
  const active = f.group("s-active", 100);
  const shared = f.group("shared-plan", 100);
  const child = f.group("kw-s-active-worker", 100);
  const inactive = f.group("s-inactive", 100);
  const release = protectSessionStorage(f.store, ["s-active", "shared-plan"], f.env);
  try {
    const report = cleanSessionStorage(f.env, { force: true, now: f.now })!;
    assert.equal(report.protectedBytes, 120);
    [...active, ...shared, ...child].forEach(path => assert.ok(existsSync(path)));
    inactive.forEach(path => assert.equal(existsSync(path), false));
  } finally { release(); }
  cleanSessionStorage(f.env, { force: true, now: f.now });
  [...active, ...shared, ...child].forEach(path => assert.equal(existsSync(path), false));
});

test("retention: an active oversized history is preserved and reports the temporary excess", t => {
  const f = fixture(t);
  const recent = f.group("s-current", 0);
  const report = cleanSessionStorage({ ...f.env, TALOS_STORAGE_MAX_MB: String(1 / 1_048_576) }, { force: true, now: f.now })!;
  assert.equal(report.removedFiles, 0);
  assert.equal(report.overBudget, true);
  recent.forEach(path => assert.ok(existsSync(path)));
});

test("retention: dry run is nondestructive and repeated maintenance is throttled", t => {
  const f = fixture(t);
  const old = f.group("s-old", 100);
  const report = cleanSessionStorage(f.env, { dryRun: true, now: f.now })!;
  assert.equal(report.removedFiles, 4);
  old.forEach(path => assert.ok(existsSync(path)));
  assert.equal(existsSync(join(f.env.TALOS_CONFIG_DIR, "storage-retention.json")), false);
  cleanSessionStorage(f.env, { now: f.now });
  const later = f.group("s-later", 100);
  assert.equal(cleanSessionStorage(f.env, { now: f.now + 10 }), null);
  later.forEach(path => assert.ok(existsSync(path)));
});

test("retention: never follows project or artifact symlinks and leaves custom storage untouched", t => {
  const f = fixture(t);
  f.group("s-old", 100);
  const outside = join(f.root, "outside");
  const privateFile = f.file(join(outside, "sessions", "private.jsonl"), 100);
  const linkType = process.platform === "win32" ? "junction" : "dir";
  symlinkSync(outside, join(dirname(dirname(f.store)), `linked-${"a".repeat(24)}`), linkType);
  symlinkSync(outside, join(f.store, "linked-artifacts"), linkType);
  const custom = f.file(join(f.cwd, "custom-sessions", "private.jsonl"), 100);
  cleanSessionStorage(f.env, { force: true, now: f.now });
  assert.ok(existsSync(privateFile));
  assert.ok(existsSync(custom));
});

test("retention: bootstrap protects a resumed old conversation before automatic cleanup", async t => {
  const f = fixture(t);
  const session = Session.create(f.store, "s-resume");
  session.append({ role: "user", content: [{ type: "text", text: "keep this conversation" }] });
  const file = join(f.store, "s-resume.jsonl");
  const old = new Date(f.now - 100 * DAY);
  utimesSync(file, old, old);
  const harness = await bootstrap({ cwd: f.cwd, env: f.env, continueLast: true });
  try {
    assert.equal(harness.session.id, session.id);
    assert.ok(existsSync(file));
    assert.ok(readdirSync(join(f.env.TALOS_CONFIG_DIR, "storage-leases")).length);
  } finally { harness.dispose?.(); }
  cleanSessionStorage(f.env, { force: true, now: f.now });
  assert.equal(existsSync(file), false);
});

test("retention: relative config roots resolve against the requested workspace, including lease protection", t => {
  const f = fixture(t);
  const env = { ...f.env, TALOS_CONFIG_DIR: "local-config" };
  const store = defaultSessionDir(f.cwd, env);
  const old = f.group("s-protected", 100, store);
  const release = protectSessionStorage(store, ["s-protected"], env, f.cwd);
  try {
    const report = cleanSessionStorage(env, { force: true, cwd: f.cwd, now: f.now })!;
    assert.equal(report.removedFiles, 0);
    assert.equal(report.protectedBytes, 40);
  } finally { release(); }
  cleanSessionStorage(env, { force: true, cwd: f.cwd, now: f.now });
  old.forEach(path => assert.equal(existsSync(path), false));
});
