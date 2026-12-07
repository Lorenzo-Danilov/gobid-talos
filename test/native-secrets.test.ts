import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { nativeSecretInvocation, nativePluginSecret } from "../src/plugins/native-secrets.js";

const scope = "0123456789abcdef0123";
test("native credential protocols put secret bytes only on stdin, with distinct scoped targets", () => {
  for (const platform of ["darwin", "win32"] as const) {
    const invocation = nativeSecretInvocation(platform, {}, scope, "plugin", "write", { key: "PRIVATE-FIXTURE" });
    assert.doesNotMatch(invocation.args.join(" "), /PRIVATE-FIXTURE|UFJJVkFURS1GSVhUVVJF/);
    assert.ok(invocation.input); assert.doesNotMatch(invocation.args.join(" "), /plugin.*PRIVATE/);
    if (platform === "darwin") { assert.ok(invocation.input.length < 4096); assert.deepEqual(invocation.args, ["-i", "-q"]); }
    else assert.match(Buffer.from(invocation.args.at(-1)!, "base64").toString("utf16le"), /CredWriteW/);
    assert.throws(() => nativeSecretInvocation(platform, {}, scope, "plugin", "write", { key: "a".repeat(2561) }), /2560/);
    assert.throws(() => nativeSecretInvocation(platform, {}, scope, "plugin\ncommand", "write", {}), /Identità/);
  }
});
test("native vault parsing distinguishes missing items from access failure and rejects malformed data", () => {
  const execute = (status: number, stdout: string, stderr = "") => (() => ({ status, stdout, stderr })) as unknown as typeof spawnSync;
  const encoded = Buffer.from(JSON.stringify({ key: "value" })).toString("base64");
  assert.deepEqual(nativePluginSecret("darwin", {}, scope, "plugin", "read", undefined, execute(0, "talos-json-v1:" + encoded)), { key: "value" });
  assert.deepEqual(nativePluginSecret("win32", {}, scope, "plugin", "read", undefined, execute(0, encoded)), { key: "value" });
  assert.deepEqual(nativePluginSecret("darwin", {}, scope, "plugin", "read", undefined, execute(44, "", "The specified item could not be found in the keychain.")), {});
  assert.throws(() => nativePluginSecret("darwin", {}, scope, "plugin", "write", {}, execute(1, "", "Access denied")), /nessun ripiego/);
  assert.throws(() => nativePluginSecret("win32", {}, scope, "plugin", "read", undefined, execute(0, "not base64")), /non valida/);
});
test("actual Windows Credential Manager round-trips a temporary probe and removes it", { skip: process.env.TALOS_TEST_WINDOWS_VAULT !== "1", timeout: 30000 }, () => {
  const executable = process.platform === "win32" ? nativeSecretInvocation("win32", process.env, scope, "probe", "read").command : "/mnt/c/WINDOWS/System32/WindowsPowerShell/v1.0/powershell.exe";
  assert.ok(existsSync(executable));
  const run = ((_: string, args: string[], options: object) => spawnSync(executable, args, options)) as typeof spawnSync;
  const unique = randomBytes(10).toString("hex"), other = randomBytes(10).toString("hex"), values = { key: "temporary-native-probe-" + randomBytes(8).toString("hex"), note: "日本語 · è · $quotes ' \"" };
  try {
    nativePluginSecret("win32", process.env, unique, "talos-test-probe", "write", values, run);
    assert.deepEqual(nativePluginSecret("win32", process.env, unique, "talos-test-probe", "read", undefined, run), values);
    assert.deepEqual(nativePluginSecret("win32", process.env, other, "talos-test-probe", "read", undefined, run), {});
    nativePluginSecret("win32", process.env, unique, "talos-test-probe", "write", { key: "rotated-probe" }, run);
    assert.deepEqual(nativePluginSecret("win32", process.env, unique, "talos-test-probe", "read", undefined, run), { key: "rotated-probe" });
  } finally { nativePluginSecret("win32", process.env, unique, "talos-test-probe", "delete", undefined, run); }
  assert.deepEqual(nativePluginSecret("win32", process.env, unique, "talos-test-probe", "read", undefined, run), {});
});
test("actual macOS Keychain round-trip removes the temporary probe", { skip: process.platform !== "darwin" || process.env.TALOS_TEST_MACOS_VAULT !== "1", timeout: 30000 }, () => {
  const unique = randomBytes(10).toString("hex"), values = { key: "temporary-native-probe", note: "è 日本語" };
  try {
    nativePluginSecret("darwin", process.env, unique, "talos-test-probe", "write", values);
    assert.deepEqual(nativePluginSecret("darwin", process.env, unique, "talos-test-probe", "read"), values);
  } finally { nativePluginSecret("darwin", process.env, unique, "talos-test-probe", "delete"); }
  assert.deepEqual(nativePluginSecret("darwin", process.env, unique, "talos-test-probe", "read"), {});
});
