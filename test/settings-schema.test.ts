import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import { buildConfig } from "../src/core/config.js";
import { managedPolicy } from "../src/core/managed-policy.js";
import { loadPermissionRules, savePermissionRules } from "../src/core/permission-rules.js";
import { SETTINGS_SCHEMAS, settingsSchema, settingsSchemaText, type SettingsSchemaName } from "../src/core/settings-schema.js";
import { checkOutputSchema, outputSchemaError, type OutputSchema } from "../src/core/structured-output.js";
import { runCliSubcommand } from "../src/tui/cli-subcommands.js";

const root = resolve(import.meta.dirname, "..");
const source = (file: string): string => readFileSync(join(root, "src", file), "utf8");
const body = (file: string, name: string): string => new RegExp(`function ${name}\\([\\s\\S]*?\\n}\\n`).exec(source(file))?.[0] ?? assert.fail(`${file}: ${name}`);
const names = (text: string, ...patterns: readonly RegExp[]): readonly string[] => [...new Set(patterns.flatMap(pattern => [...text.matchAll(pattern)].map(match => match[1]!)))].sort();
const rawKeys = (text: string): readonly string[] => names(text, /\braw\["([\w-]+)"\]/g);
const problem = (name: SettingsSchemaName, value: unknown): string | null => outputSchemaError(settingsSchema(name) as OutputSchema, value);

function keys(name: SettingsSchemaName, ...path: readonly string[]): readonly string[] {
  type Node = { properties?: Record<string, Node>; anyOf?: readonly Node[] };
  const fields = (node: Node): Record<string, Node> => node.properties ?? node.anyOf?.find(option => option.properties)?.properties ?? assert.fail(path.join("."));
  const node = path.reduce<Node>((current, key) => fields(current)[key] ?? assert.fail(key), settingsSchema(name) as Node);
  return Object.keys(fields(node)).filter(key => key !== "$schema").sort();
}

const OTHER_READERS: Readonly<Record<string, readonly string[]>> = {
  "core/update-policy.ts": ["update", "autoupdate", "ignoreUpdates"],
  "core/vibe-profiles.ts": ["vibeProfiles"],
  "core/custom-providers.ts": ["customProviders"],
  "core/credentials.ts": ["providers"],
  "providers/openrouter-rules.ts": ["openrouter"],
  "core/title-model.ts": ["titleModel"],
  "core/resting-cache.ts": ["cacheRestUsd"],
  "providers/model-settings.ts": ["models"],
  "providers/key-command.ts": ["apiKeyCommands"],
  "core/hidden-models.ts": ["hiddenModels"],
  "core/send-key.ts": ["sendKey"],
  "core/saved-switch.ts": ["keepAwake", "vimKeys", "cacheWarm", "strictTools"],
  "core/response-language.ts": ["responseLanguage"],
  "core/response-style.ts": ["responseStyle"],
  "core/review-rules.ts": ["autoReview"],
  "core/remote-texts.ts": ["remoteInstructions", "remoteSkills"],
  "core/main-agent.ts": ["agent"],
  "notifications/settings.ts": ["notifications"],
  "tools/format-file.ts": ["formatters"],
  "tools/memory-cap.ts": ["commandMemoryMb"],
  "core/storage-retention.ts": ["cleanupPeriodDays"],
  "plugins/plugin-policy.ts": ["prependPlugins", "appendPlugins", "pluginConfigs"],
};

test("every key Talos reads from config.json is in the schema, and nothing else", () => {
  const main = rawKeys(body("core/config.ts", "parseConfigFile"));
  for (const [file, fields] of Object.entries(OTHER_READERS)) for (const field of fields) assert.match(source(file), new RegExp(`\\b${field}\\b`), `${file}: ${field}`);
  assert.deepEqual(keys("config"), [...new Set([...main, ...Object.values(OTHER_READERS).flat()])].sort());
  const saved = names(body("core/settings.ts", "mergeSettings"), /next\["([\w-]+)"\]/g);
  const switches = names(source("core/saved-switch.ts"), /field: "(\w+)"/g);
  for (const key of [...saved, ...switches]) assert.ok(keys("config").includes(key), `config.json: ${key}`);
});

test("the nested groups follow their parsers", () => {
  assert.deepEqual(keys("config", "ui"), rawKeys(body("core/config.ts", "parseUi")));
  assert.deepEqual(keys("config", "compaction"), rawKeys(body("core/config.ts", "parseCompaction")));
  assert.deepEqual(keys("config", "fusion"), rawKeys(body("core/fusion.ts", "parseFusion")));
  assert.deepEqual(keys("config", "user-guide"), rawKeys(body("core/user-guide.ts", "parseUserGuide")));
  assert.deepEqual(keys("config", "user-guide", "speech"), rawKeys(body("core/user-guide.ts", "parseSpeech")));
  assert.deepEqual(keys("config", "notifications"), names(source("notifications/settings.ts"), /stored\["(\w+)"\]/g));
});

test("the company file schema follows the policy parser", () => {
  const parser = body("core/managed-policy.ts", "parsePolicy");
  const read = names(parser, /\braw\["(\w+)"\]/g, /(?:texts|flag|text)\(raw, "(\w+)"\)/g, /group\("(\w+)"\)/g);
  const plugins = ["prependPlugins", "appendPlugins", "pluginConfigs", "allowManagedModsOnly"];
  for (const field of plugins) assert.ok(source("plugins/plugin-policy.ts").includes(field), field);
  assert.deepEqual(keys("managed"), [...new Set([...read, ...plugins, "permissions", "allow", "ask", "deny"])].sort());
  const nested = names(parser, /(?:texts|flag|text)\(from, "(\w+)"\)/g, /from\["(\w+)"\]/g);
  assert.deepEqual([...keys("managed", "sandbox"), ...keys("managed", "network")].sort(), nested);
  assert.deepEqual(keys("managed", "limits"), ["costUsd", "tokens", "turns"]);
});

test("the guide explains every field of the company file in a table", () => {
  const rows = readFileSync(join(root, "docs", "regole-aziendali.md"), "utf8").split("\n").filter(line => line.startsWith("|"));
  const fields = [...keys("managed"), ...["sandbox", "limits", "network", "autoReview"].flatMap(group => keys("managed", group))];
  assert.deepEqual(fields.filter(field => !rows.some(row => row.includes(`\`${field}\``))), []);
});

test("a new reader of the personal settings must be compared with the schema", () => {
  const files = readdirSync(join(root, "src"), { recursive: true, encoding: "utf8" }).filter(file => file.endsWith(".ts"));
  const readers = files.filter(file => /readConfigObject\(globalConfig(?:File|Path)\(env\)!?\)\["(\w+)"\]/.test(source(file)))
    .flatMap(file => names(source(file), /readConfigObject\(globalConfig(?:File|Path)\(env\)!?\)\["(\w+)"\]/g).map(key => ({ file: relative(root, file), key })));
  assert.ok(readers.length >= 2);
  for (const { file, key } of readers) assert.ok(keys("config").includes(key), `${file}: ${key}`);
});

test("the shipped files match the code and use only standard keywords", () => {
  for (const name of SETTINGS_SCHEMAS) {
    assert.equal(readFileSync(join(root, "schemas", `${name}.schema.json`), "utf8"), settingsSchemaText(name) + "\n", `talos schema ${name} > schemas/${name}.schema.json`);
    checkOutputSchema(settingsSchema(name));
  }
});

test("the schemas accept real settings and point out mistakes", () => {
  const example = /```json\n([\s\S]*?)```/.exec(readFileSync(join(root, "docs", "regole-aziendali.md"), "utf8"))![1]!;
  assert.equal(problem("managed", JSON.parse(example)), null);
  assert.match(problem("managed", { limit: {} })!, /limit/);
  assert.equal(problem("config", { $schema: "./x.json", model: "a/b", effort: "high", contextWindow: "500k", "user-guide": { enabled: true, speech: "x" }, fusion: false, somethingElse: 1 }), null);
  assert.match(problem("config", { effort: "tanto" })!, /effort/);
  assert.match(problem("config", { ui: { tema: "x" } })!, /tema/);
  assert.equal(problem("permissions", { allow: ["Bash(git status)"], deny: [] }), null);
  assert.match(problem("permissions", { allow: "Bash" })!, /allow/);
});

test("Talos accepts $schema in the three files and keeps it when it saves the rules", t => {
  const home = mkdtempSync(join(tmpdir(), "settings-schema-")), config = join(home, "config");
  t.after(() => rmSync(home, { recursive: true, force: true }));
  mkdirSync(config);
  const save = (name: string, value: unknown): string => { const file = join(config, name); writeFileSync(file, JSON.stringify(value)); return file; };
  const managed = save("managed.json", { $schema: "./managed.schema.json", limits: { turns: 3 } });
  save("config.json", { $schema: "./config.schema.json", model: "a/b" });
  const permissions = save("permissions.json", { $schema: "./permissions.schema.json", allow: ["Read"] });
  const env = { HOME: home, TALOS_CONFIG_DIR: config, TALOS_MANAGED_PERMISSIONS: managed };
  assert.equal(buildConfig({ cwd: home, env }).model, "a/b");
  assert.equal(managedPolicy(env, join(home, "missing")).limits?.turns, 3);
  assert.deepEqual(loadPermissionRules(env, home).allow, ["Read"]);
  savePermissionRules(env, { allow: [], ask: ["Bash"], deny: [] });
  assert.deepEqual(JSON.parse(readFileSync(permissions, "utf8")), { $schema: "./permissions.schema.json", allow: [], ask: ["Bash"], deny: [] });
});

test("talos schema prints the schema and explains a wrong name", async () => {
  const out: string[] = [], errors: string[] = [];
  const context = { env: {}, cwd: root, columns: 80, tr: (italian: string, _english: string, values?: Readonly<Record<string, string | number>>) => italian.replace(/\{(\w+)\}/g, (all, key: string) => String(values?.[key] ?? all)),
    write: (text: string) => { out.push(text); }, warn: (text: string) => { errors.push(text); } };
  assert.equal(await runCliSubcommand(["schema", "config"], context), 0);
  assert.equal(JSON.parse(out[0]!).properties.model.type, "string");
  assert.equal(await runCliSubcommand(["schema", "altro"], context), 2);
  assert.match(errors[0]!, /altro/);
});
