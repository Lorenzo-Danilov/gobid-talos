import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, readFileSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cachedCliModels, claudeModelsFromInitialize, codexModelsFromList, refreshCliModels, CLI_MODELS_TTL_MS } from "../src/providers/cli-models.js";
import { AnthropicOAuthProvider } from "../src/providers/anthropic-oauth.js";
import { ANTHROPIC_MODELS } from "../src/providers/catalog.js";
import { retryConfigFromEnv, withRetry } from "../src/providers/retry.js";

test("CLI rows become one entry per versioned model, in CLI order", () => {
  assert.deepEqual(claudeModelsFromInitialize([
    { value: "default", resolvedModel: "claude-opus-5-5", displayName: "Default (recommended)", description: "Opus 5.5 · Best for everyday, complex tasks" },
    { value: "opus", resolvedModel: "claude-opus-5-5", displayName: "Opus 5.5", description: "Most capable for ambitious work" },
    { value: "claude-fable-5-1", resolvedModel: "claude-fable-5-1", displayName: "Fable 5.1", description: "" },
    { value: "claude-opus-5-5", resolvedModel: "claude-opus-5-5", displayName: "Opus 5.5 (again)" },
  ]), [
    { id: "claude-opus-5-5", label: "Opus 5.5", description: "Most capable for ambitious work" },
    { id: "claude-fable-5-1", label: "Fable 5.1" },
  ]);
  assert.deepEqual(codexModelsFromList([
    { id: "gpt-6-astra", model: "gpt-6-astra", displayName: "GPT-6-Astra", description: "Frontier intelligence", hidden: false },
    { id: "internal", model: "internal", displayName: "Internal", hidden: true },
  ]), [{ id: "gpt-6-astra", label: "GPT-6-Astra", description: "Frontier intelligence" }]);
});

test("the installed Claude CLI supplies the models, and an update invalidates them", { skip: process.platform === "win32" }, async (t) => {
  const root = mkdtempSync(join(tmpdir(), "talos-cli-models-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const bin = join(root, "bin");
  mkdirSync(bin);
  const claude = join(bin, "claude");
  const fakeCli = (model: string): void => {
    writeFileSync(claude, `#!/bin/sh\nread line\necho '{"type":"system","subtype":"log"}'\necho '{"type":"control_response","response":{"subtype":"success","request_id":"talos-models","response":{"models":[{"value":"opus","resolvedModel":"${model}","displayName":"Opus","description":"Most capable"}]}}}'\n`);
    chmodSync(claude, 0o755);
  };
  const env = { PATH: bin, TALOS_CONFIG_DIR: join(root, "config") };
  fakeCli("claude-opus-5-5");

  assert.equal(cachedCliModels("claude", env), undefined, "nothing cached before the CLI is read");
  await refreshCliModels(env, { timeoutMs: 5000 });
  const first = cachedCliModels("claude", env);
  const provider = new AnthropicOAuthProvider({ accessToken: "t", refreshToken: "", expiresAt: Date.now() + 60_000 } as never, env, undefined, first);

  fakeCli("claude-opus-6");
  utimesSync(claude, new Date(), new Date(Date.now() + 10_000));
  const stale = cachedCliModels("claude", env);
  await refreshCliModels(env, { timeoutMs: 5000 });

  assert.deepEqual({
    first, models: provider.models, label: withRetry(provider, retryConfigFromEnv({})).modelLabels?.get("claude-opus-5-5")?.label,
    stale, updated: cachedCliModels("claude", env)?.map((model) => model.id),
    staticFallback: new AnthropicOAuthProvider({ accessToken: "t", refreshToken: "", expiresAt: 0 } as never, env).models,
  }, {
    first: [{ id: "claude-opus-5-5", label: "Opus", description: "Most capable" }],
    models: ["claude-opus-5-5"], label: "Opus",
    stale: undefined, updated: ["claude-opus-6"],
    staticFallback: ANTHROPIC_MODELS,
  });
});

test("a missing or silent CLI leaves the static catalog", { skip: process.platform === "win32" }, async (t) => {
  const root = mkdtempSync(join(tmpdir(), "talos-cli-models-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const bin = join(root, "bin");
  mkdirSync(bin);
  writeFileSync(join(bin, "codex"), "#!/bin/sh\nsleep 5\n");
  chmodSync(join(bin, "codex"), 0o755);
  const env = { PATH: bin, TALOS_CONFIG_DIR: join(root, "config") };
  await refreshCliModels(env, { timeoutMs: 300 });
  assert.deepEqual([cachedCliModels("claude", env), cachedCliModels("codex", env)], [undefined, undefined]);
});

test("CLI inventories refresh without replacing the binary and are isolated by account", {skip:process.platform==='win32'},async t=>{
 const root=mkdtempSync(join(tmpdir(),'talos-cli-fresh-'));t.after(()=>rmSync(root,{recursive:true,force:true}));
 const bin=join(root,'bin'),config=join(root,'config'),auth=join(root,'claude');mkdirSync(bin);mkdirSync(auth);
 const model=join(root,'model');writeFileSync(model,'claude-fable-5-1');
 const executable=join(bin,'claude');
 writeFileSync(executable,`#!/bin/sh
read request
read model < "${model}" || true
printf '{"type":"control_response","response":{"subtype":"success","request_id":"talos-models","response":{"models":[{"value":"fable","resolvedModel":"%s","displayName":"Fable"}]}}}\\n' "$model"
`);chmodSync(executable,0o755);
 const env={PATH:bin,TALOS_CONFIG_DIR:config,CLAUDE_CONFIG_DIR:auth};
 await refreshCliModels(env,{names:['claude'],timeoutMs:2000});assert.equal(cachedCliModels('claude',env)?.[0]?.id,'claude-fable-5-1');
 writeFileSync(model,'claude-fable-5-2');
 await refreshCliModels(env,{names:['claude'],force:true,timeoutMs:2000});assert.equal(cachedCliModels('claude',env)?.[0]?.id,'claude-fable-5-2');
 const path=join(config,'cli-models.json'),saved=JSON.parse(readFileSync(path,'utf8'));saved.claude.fetchedAt=Date.now()-CLI_MODELS_TTL_MS-1;writeFileSync(path,JSON.stringify(saved));
 assert.equal(cachedCliModels('claude',env),undefined);assert.equal(cachedCliModels('claude',env,{allowStale:true})?.[0]?.id,'claude-fable-5-2');
 writeFileSync(model,'claude-fable-next');await refreshCliModels(env,{names:['claude'],timeoutMs:2000});assert.equal(cachedCliModels('claude',env)?.[0]?.id,'claude-fable-next');
 writeFileSync(join(auth,'.credentials.json'),'{"account":"different"}');assert.equal(cachedCliModels('claude',env,{allowStale:true}),undefined);
});
test('a model exposed only by the CLI default alias is still discoverable',()=>{
 assert.deepEqual(claudeModelsFromInitialize([{value:'default',resolvedModel:'claude-fable-5-2',displayName:'Default'}]),[{id:'claude-fable-5-2',label:'claude-fable-5-2'}]);
});

test("a renewed token keeps the cached inventory, a different account drops it", { skip: process.platform === "win32" }, async (t) => {
  const root = mkdtempSync(join(tmpdir(), "talos-cli-account-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const bin = join(root, "bin"), config = join(root, "config"), auth = join(root, "claude");
  mkdirSync(bin); mkdirSync(auth);
  const executable = join(bin, "claude");
  writeFileSync(executable, `#!/bin/sh
read request
printf '{"type":"control_response","response":{"subtype":"success","request_id":"talos-models","response":{"models":[{"value":"fable","resolvedModel":"claude-fable-5-2","displayName":"Fable 5.2"}]}}}\\n'
`);
  chmodSync(executable, 0o755);
  const credentials = join(auth, ".credentials.json");
  const write = (accessToken: string, accountUuid: string) => writeFileSync(credentials, JSON.stringify({ claudeAiOauth: { accessToken, accountUuid, organizationUuid: "org" } }));
  write("first", "account-a");
  const env = { PATH: bin, TALOS_CONFIG_DIR: config, CLAUDE_CONFIG_DIR: auth };
  await refreshCliModels(env, { names: ["claude"], timeoutMs: 2000 });
  write("renewed-and-longer", "account-a");
  utimesSync(credentials, new Date(Date.now() + 60_000), new Date(Date.now() + 60_000));
  assert.equal(cachedCliModels("claude", env, { allowStale: true })?.[0]?.id, "claude-fable-5-2");
  write("renewed-and-longer", "account-b");
  assert.equal(cachedCliModels("claude", env, { allowStale: true }), undefined);
});

test("the static catalog offers the current Claude models when the CLI is silent", () => {
  assert.ok(ANTHROPIC_MODELS.includes("claude-fable-5-2"));
  assert.ok(ANTHROPIC_MODELS.includes("claude-haiku-5-5"));
});
