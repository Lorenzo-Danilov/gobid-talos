import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  resolveOpenRouterAccess,
  openRouterApiKey,
  writeOpenRouterCreds,
} from "../src/providers/openrouter-auth.js";
import { saveCredential } from "../src/core/credentials.js";

function isoEnv(): NodeJS.ProcessEnv {
  const home = mkdtempSync(join(tmpdir(), "or-coex-home-"));
  const credsDir = mkdtempSync(join(tmpdir(), "or-coex-creds-"));
  return {
    HOME: home,
    USERPROFILE: home,
    TALOS_OPENROUTER_CREDS_FILE: join(credsDir, "openrouter.json"),
  } as NodeJS.ProcessEnv;
}

function withHome(_env: NodeJS.ProcessEnv, fn: () => void): void {
  fn();
}


test("nessuna fonte: configured=false, available vuoto, niente apiKey", () => {
  const env = isoEnv();
  withHome(env, () => {
    const access = resolveOpenRouterAccess(env);
    assert.equal(access.configured, false);
    assert.deepEqual(access.available, []);
    assert.equal(access.apiKey, undefined);
    assert.equal(access.method, undefined);
    assert.match(access.reason, /nessuna fonte/i);
    assert.equal(openRouterApiKey(env), null);
  });
});


test("solo env nuda: method=env", () => {
  const env = isoEnv();
  env["OPENROUTER_API_KEY"] = "sk-or-env-only";
  withHome(env, () => {
    const access = resolveOpenRouterAccess(env);
    assert.equal(access.configured, true);
    assert.equal(access.method, "env");
    assert.equal(access.apiKey, "sk-or-env-only");
    assert.deepEqual(access.available, ["env"]);
    assert.equal(openRouterApiKey(env), "sk-or-env-only");
  });
});

test("solo env scoped (TALOS_OPENROUTER_API_KEY): method=env", () => {
  const env = isoEnv();
  env["TALOS_OPENROUTER_API_KEY"] = "sk-or-scoped";
  withHome(env, () => {
    const access = resolveOpenRouterAccess(env);
    assert.equal(access.method, "env");
    assert.equal(access.apiKey, "sk-or-scoped");
  });
});

test("solo OAuth (file): method=oauth", () => {
  const env = isoEnv();
  writeOpenRouterCreds(env, { apiKey: "sk-or-oauth-file", source: "oauth", obtainedAt: 123 });
  withHome(env, () => {
    const access = resolveOpenRouterAccess(env);
    assert.equal(access.configured, true);
    assert.equal(access.method, "oauth");
    assert.equal(access.apiKey, "sk-or-oauth-file");
    assert.deepEqual(access.available, ["oauth"]);
    assert.equal(openRouterApiKey(env), "sk-or-oauth-file");
  });
});

test("solo file manuale: method=manual", () => {
  const env = isoEnv();
  writeOpenRouterCreds(env, { apiKey: "sk-or-manual-file", source: "manual", obtainedAt: 0 });
  withHome(env, () => {
    const access = resolveOpenRouterAccess(env);
    assert.equal(access.method, "manual");
    assert.equal(access.apiKey, "sk-or-manual-file");
  });
});

test("solo config salvato (config.json): method=saved", () => {
  const env = isoEnv();
  withHome(env, () => {
    assert.ok(saveCredential(env, "openrouter", { apiKey: "sk-or-saved" }));
    const access = resolveOpenRouterAccess(env);
    assert.equal(access.configured, true);
    assert.equal(access.method, "saved");
    assert.equal(access.apiKey, "sk-or-saved");
    assert.deepEqual(access.available, ["saved"]);
  });
});


test("coesistenza env + OAuth: env vince, entrambi in available, nessun conflitto", () => {
  const env = isoEnv();
  env["OPENROUTER_API_KEY"] = "sk-or-env-wins";
  writeOpenRouterCreds(env, { apiKey: "sk-or-oauth-loser", source: "oauth", obtainedAt: 999 });
  withHome(env, () => {
    const access = resolveOpenRouterAccess(env);
    assert.equal(access.configured, true);
    assert.equal(access.method, "env");
    assert.equal(access.apiKey, "sk-or-env-wins");
    assert.deepEqual(access.available, ["env", "oauth"]);
    assert.match(access.reason, /piu' fonti|precedenza/i);
  });
});

test("coesistenza saved + OAuth: saved vince su file", () => {
  const env = isoEnv();
  writeOpenRouterCreds(env, { apiKey: "sk-or-oauth", source: "oauth", obtainedAt: 1 });
  withHome(env, () => {
    assert.ok(saveCredential(env, "openrouter", { apiKey: "sk-or-saved-wins" }));
    const access = resolveOpenRouterAccess(env);
    assert.equal(access.method, "saved");
    assert.equal(access.apiKey, "sk-or-saved-wins");
    assert.deepEqual(access.available, ["saved", "oauth"]);
  });
});

test("coesistenza completa env + saved + OAuth: env vince, available ordinato", () => {
  const env = isoEnv();
  env["OPENROUTER_API_KEY"] = "sk-or-env";
  writeOpenRouterCreds(env, { apiKey: "sk-or-oauth", source: "oauth", obtainedAt: 1 });
  withHome(env, () => {
    assert.ok(saveCredential(env, "openrouter", { apiKey: "sk-or-saved" }));
    const access = resolveOpenRouterAccess(env);
    assert.equal(access.method, "env");
    assert.equal(access.apiKey, "sk-or-env");
    assert.deepEqual(access.available, ["env", "saved", "oauth"]);
    assert.equal(access.configured, true);
  });
});


test("invariante: qualsiasi singola fonte presente => configured=true", () => {
  const cases: Array<(env: NodeJS.ProcessEnv) => void> = [
    (e) => { e["OPENROUTER_API_KEY"] = "sk-or-a"; },
    (e) => { e["TALOS_OPENROUTER_API_KEY"] = "sk-or-b"; },
    (e) => { saveCredential(e, "openrouter", { apiKey: "sk-or-c" }); },
    (e) => { writeOpenRouterCreds(e, { apiKey: "sk-or-d", source: "oauth", obtainedAt: 0 }); },
    (e) => { writeOpenRouterCreds(e, { apiKey: "sk-or-e", source: "manual", obtainedAt: 0 }); },
  ];
  for (const setup of cases) {
    const env = isoEnv();
    withHome(env, () => {
      setup(env);
      const access = resolveOpenRouterAccess(env);
      assert.equal(access.configured, true);
      assert.ok(access.apiKey && access.apiKey.length > 0);
      assert.ok(access.method);
    });
  }
});


test("storage off: env funziona ancora, file/config ignorati", () => {
  const env = isoEnv();
  env["TALOS_NO_GLOBAL_CONFIG"] = "1";
  env["OPENROUTER_API_KEY"] = "sk-or-env-still";
  withHome(env, () => {
    const access = resolveOpenRouterAccess(env);
    assert.equal(access.method, "env");
    assert.equal(access.apiKey, "sk-or-env-still");
    assert.deepEqual(access.available, ["env"]);
  });
});

test("storage off senza env: non configurato (nessun crash)", () => {
  const env = isoEnv();
  env["TALOS_NO_GLOBAL_CONFIG"] = "1";
  withHome(env, () => {
    const access = resolveOpenRouterAccess(env);
    assert.equal(access.configured, false);
    assert.deepEqual(access.available, []);
  });
});
