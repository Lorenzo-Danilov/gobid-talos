import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ruleDecision, savePermissionRules, setSessionPermissionRules } from "../src/core/permission-rules.js";

test("la decisione unisce le regole salvate e quelle della sessione", () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-regole-"));
  try {
    const env = { TALOS_CONFIG_DIR: dir }, session = {};
    const call = { type: "tool_call" as const, id: "x", name: "bash", input: { command: "git push" } };
    savePermissionRules(env, { allow: ["Bash(git push)"], ask: [], deny: [] });
    setSessionPermissionRules(session, { allow: [], ask: [], deny: ["Bash(git push)"] });
    expect(ruleDecision({ env, cwd: dir }, call)).toBe("allow");
    expect(ruleDecision({ env, cwd: dir, session }, call)).toBe("deny");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
