import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { bootstrap } from "../src/core/bootstrap.js";

const HOOK = { event: "PreToolUse", command: process.execPath, args: ["-e", "process.exit(0)"] };

function machine() {
  const root = mkdtempSync(join(tmpdir(), "talos-safe-")), cwd = join(root, "repo"), config = join(root, "config"), managed = join(root, "managed.json");
  const put = (path: string, content: string) => { mkdirSync(join(path, ".."), { recursive: true }); writeFileSync(path, content); };
  const extension = (name: string) => `export default pi => { pi.registerCommand("${name}", { description: "x", handler: async () => {} }); };`;
  const plugin = (name: string) => {
    put(join(root, name, ".claude-plugin/plugin.json"), JSON.stringify({ name }));
    put(join(root, name, "skills/hello/SKILL.md"), "---\nname: hello\ndescription: Hello\n---\nhello");
    return join(root, name);
  };
  put(join(root, ".talos/skills/mine/SKILL.md"), "---\nname: mine\ndescription: Mine\n---\nmine");
  put(join(cwd, ".talos/skills/shared/SKILL.md"), "---\nname: shared\ndescription: Shared\n---\nshared");
  put(join(root, "extra/SKILL.md"), "---\nname: extra\ndescription: Extra\n---\nextra");
  put(join(config, "hooks.json"), JSON.stringify({ hooks: { personal: HOOK } }));
  put(join(cwd, ".talos/hooks.json"), JSON.stringify({ hooks: { local: HOOK } }));
  put(join(config, "mcp.json"), JSON.stringify({ mcpServers: { tools: { command: process.execPath, args: ["-e", ""] } } }));
  put(join(config, "extensions/user.mjs"), extension("fromuser"));
  put(join(cwd, ".talos/extensions/project.mjs"), extension("fromproject"));
  put(managed, JSON.stringify({ hooks: { audit: HOOK }, permissionModes: ["normal", "plan"], prependPlugins: ["company"], pluginFolders: [join(root, "company")] }));
  const env: NodeJS.ProcessEnv = { HOME: root, TALOS_CONFIG_DIR: config, TALOS_MANAGED_PERMISSIONS: managed, TALOS_DEFAULT_TRUST: "trust", TALOS_WORKSPACE_SESSIONS: "0", TALOS_MODELS_DEV: "0",
    TALOS_SKILLS: join(root, "extra"), CLAUDE_CODE_PLUGIN_DIRS: [plugin("company"), plugin("personal")].join(process.platform === "win32" ? ";" : ":") };
  return { cwd, env, put, config, managed };
}

async function loaded(cwd: string, env: NodeJS.ProcessEnv) {
  const harness = await bootstrap({ cwd, env });
  try {
    await harness.plugins.reload(); await harness.hooks.reload(); await harness.host.reload();
    return { skills: harness.reloadSkills().map(skill => skill.name).sort(), hooks: harness.hooks.inventory().map(entry => entry.key).sort(),
      mcp: Object.keys(harness.mcp!.configurations()), commands: ["fromuser", "fromproject"].filter(name => harness.host.commands.has(name)) };
  } finally { harness.dispose?.(); }
}

test("safe mode turns off everything the person and the project added, never what the company set", async () => {
  const { cwd, env } = machine();
  assert.deepEqual(await loaded(cwd, env), { skills: ["company:hello", "extra", "mine", "personal:hello", "shared"], hooks: ["managed:audit", "project:local", "user:personal"],
    mcp: ["tools"], commands: ["fromuser", "fromproject"] });
  assert.deepEqual(await loaded(cwd, { ...env, TALOS_SAFE_MODE: "1" }), { skills: ["company:hello"], hooks: ["managed:audit"], mcp: [], commands: [] });
});

test("a personal plugin stays off in safe mode even when the person listed it first", async () => {
  const { cwd, env, put, config } = machine(), { TALOS_MANAGED_PERMISSIONS: _company, ...own } = env;
  put(join(config, "config.json"), JSON.stringify({ prependPlugins: ["personal"] }));
  assert.deepEqual((await loaded(cwd, { ...own, TALOS_SAFE_MODE: "1" })).skills, []);
});
