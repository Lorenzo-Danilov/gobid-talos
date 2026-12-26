import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { loadPermissionRules } from "../src/core/permission-rules.js";
import { useRegistryReader, type RegistryAnswer } from "../src/core/registry-policy.js";
import { gitOutput } from "../src/tools/git-output.js";

const key = (keys: readonly string[], settings?: unknown): RegistryAnswer => ({ kind: "key", keys, values: new Map(settings ? [["settings", { type: "REG_SZ", data: JSON.stringify(settings) }]] : []) });

test("company-only rules keep the registry allow rules and drop the user's", t => {
  const root = mkdtempSync(join(tmpdir(), "merged-policy-")), file = join(root, "managed.json");
  const base = "HKLM\\SOFTWARE\\Policies";
  const answers: Readonly<Record<string, RegistryAnswer>> = {
    [base]: key(["GobidGroup"]), [base + "\\GobidGroup"]: key(["Talos"]),
    [base + "\\GobidGroup\\Talos"]: key([], { permissions: { allow: ["Bash(git log)"] } }),
  };
  const restore = useRegistryReader({ platform: "win32", read: path => answers[path] ?? key([]) });
  t.after(() => { restore(); rmSync(root, { recursive: true, force: true }); });
  writeFileSync(file, JSON.stringify({ allowManagedPermissionRulesOnly: true, permissions: { allow: ["Bash(git status)"] } }));
  writeFileSync(join(root, "permissions.json"), JSON.stringify({ allow: ["Bash(npm test)"] }));
  const rules = loadPermissionRules({ HOME: root, TALOS_CONFIG_DIR: root, TALOS_MANAGED_PERMISSIONS: file }, root);
  assert.deepEqual(rules.allow, ["Bash(git status)", "Bash(git log)"]);
});

test("internal git commands do not receive secrets", { skip: process.platform === "win32" }, async t => {
  const root = mkdtempSync(join(tmpdir(), "git-env-")), before = { path: process.env["PATH"], secret: process.env["SERVICE_API_KEY"] };
  t.after(() => {
    process.env["PATH"] = before.path;
    if (before.secret === undefined) delete process.env["SERVICE_API_KEY"]; else process.env["SERVICE_API_KEY"] = before.secret;
    rmSync(root, { recursive: true, force: true });
  });
  writeFileSync(join(root, "git"), "#!/bin/sh\nprintf '%s|%s' \"${SERVICE_API_KEY-none}\" \"$GIT_OPTIONAL_LOCKS\"\n"); chmodSync(join(root, "git"), 0o755);
  process.env["PATH"] = root + delimiter + before.path; process.env["SERVICE_API_KEY"] = "sample";
  assert.equal(await gitOutput(root, ["status"]), "none|0");
});
