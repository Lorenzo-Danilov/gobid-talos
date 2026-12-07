import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, existsSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createPkceChallenge,
  buildAuthUrl,
  callbackUrlForPort,
  buildAuthUrlForPort,
  DEFAULT_CALLBACK_PORT,
  CALLBACK_PATH,
  exchangeCodeForKey,
  startOAuthFlow,
  validateApiKey,
  looksLikeApiKey,
  saveManualApiKey,
  readOpenRouterCreds,
  writeOpenRouterCreds,
  clearOpenRouterCreds,
  credsPath,
} from "../src/providers/openrouter-auth.js";

function tmpEnv(): NodeJS.ProcessEnv {
  const dir = mkdtempSync(join(tmpdir(), "or-auth-"));
  return { TALOS_OPENROUTER_CREDS_FILE: join(dir, "openrouter.json") } as NodeJS.ProcessEnv;
}


test("credsPath: env override > TALOS_CONFIG_DIR > default; disattivabile", () => {
  const home = mkdtempSync(join(tmpdir(), "or-auth-home-"));
  assert.equal(
    credsPath({ TALOS_OPENROUTER_CREDS_FILE: "/x/y.json" } as NodeJS.ProcessEnv),
    "/x/y.json",
  );
  assert.equal(
    credsPath({ TALOS_CONFIG_DIR: "/cfg" } as NodeJS.ProcessEnv),
    join("/cfg", "openrouter.json"),
  );
  assert.equal(
    credsPath({ HOME: home } as NodeJS.ProcessEnv),
    join(home, ".talos", "openrouter.json"),
  );
  assert.equal(credsPath({ TALOS_NO_GLOBAL_CONFIG: "1" } as NodeJS.ProcessEnv), null);
});

test("write/read/clear creds round-trip", () => {
  const env = tmpEnv();
  assert.equal(readOpenRouterCreds(env), null);
  assert.ok(writeOpenRouterCreds(env, { apiKey: "sk-or-abc12345", source: "oauth", obtainedAt: 111 }));
  const got = readOpenRouterCreds(env);
  assert.equal(got?.apiKey, "sk-or-abc12345");
  assert.equal(got?.source, "oauth");
  assert.equal(got?.obtainedAt, 111);
  assert.ok(clearOpenRouterCreds(env));
  assert.equal(readOpenRouterCreds(env), null);
});

test("readOpenRouterCreds: env key ha priorita' e non viene persistita", () => {
  const env = tmpEnv();
  env["OPENROUTER_API_KEY"] = "sk-or-fromenv";
  const got = readOpenRouterCreds(env);
  assert.equal(got?.apiKey, "sk-or-fromenv");
  assert.equal(got?.source, "manual");
  assert.equal(existsSync(credsPath(env) as string), false);
});

test("writeOpenRouterCreds: file con permessi 0600", () => {
  const env = tmpEnv();
  writeOpenRouterCreds(env, { apiKey: "sk-or-perm", source: "manual", obtainedAt: 0 });
  const path = credsPath(env) as string;
  assert.ok(existsSync(path));
  if (process.platform !== "win32") {
    const mode = statSync(path).mode & 0o777;
    assert.equal(mode, 0o600);
  }
});


test("createPkceChallenge: verifier base64url e challenge = S256(verifier)", () => {
  const ch = createPkceChallenge();
  assert.equal(ch.method, "S256");
  assert.match(ch.codeVerifier, /^[A-Za-z0-9_-]+$/);
  assert.match(ch.codeChallenge, /^[A-Za-z0-9_-]+$/);
  const expected = createHash("sha256")
    .update(ch.codeVerifier)
    .digest("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
  assert.equal(ch.codeChallenge, expected);
});

test("buildAuthUrl: include callback_url, challenge e metodo S256", () => {
  const ch = createPkceChallenge();
  const url = new URL(buildAuthUrl("http://localhost:8976/callback", ch));
  assert.equal(url.origin + url.pathname, "https://openrouter.ai/auth");
  assert.equal(url.searchParams.get("callback_url"), "http://localhost:8976/callback");
  assert.equal(url.searchParams.get("code_challenge"), ch.codeChallenge);
  assert.equal(url.searchParams.get("code_challenge_method"), "S256");
});

test("callbackUrlForPort: compone http://localhost:porta/callback", () => {
  assert.equal(callbackUrlForPort(8976), "http://localhost:8976/callback");
  assert.equal(callbackUrlForPort(), `http://localhost:${DEFAULT_CALLBACK_PORT}/callback`);
  assert.equal(callbackUrlForPort(3000, "127.0.0.1"), "http://127.0.0.1:3000/callback");
  assert.equal(CALLBACK_PATH, "/callback");
});

test("callbackUrlForPort: rifiuta porte non valide", () => {
  assert.throws(() => callbackUrlForPort(0), RangeError);
  assert.throws(() => callbackUrlForPort(70000), RangeError);
  assert.throws(() => callbackUrlForPort(1.5), RangeError);
});

test("buildAuthUrlForPort: usa il callback localhost con encoding corretto", () => {
  const ch = createPkceChallenge();
  const url = new URL(buildAuthUrlForPort(8976, ch));
  assert.equal(url.origin + url.pathname, "https://openrouter.ai/auth");
  assert.equal(url.searchParams.get("callback_url"), "http://localhost:8976/callback");
  assert.equal(url.searchParams.get("code_challenge"), ch.codeChallenge);
  assert.equal(url.searchParams.get("code_challenge_method"), "S256");
  assert.match(url.search, /callback_url=http%3A%2F%2Flocalhost%3A8976%2Fcallback/);
});

test("exchangeCodeForKey: invia code+verifier e restituisce la key", async () => {
  let captured: { url: string; body: unknown } | null = null;
  const fetchImpl = (async (url: string, init: RequestInit) => {
    captured = { url, body: JSON.parse(String(init.body)) };
    return new Response(JSON.stringify({ key: "sk-or-new" }), { status: 200 });
  }) as unknown as typeof fetch;
  const res = await exchangeCodeForKey("the-code", "the-verifier", { fetchImpl });
  assert.equal(res.ok, true);
  assert.equal(res.apiKey, "sk-or-new");
  assert.equal(captured!.url, "https://openrouter.ai/api/v1/auth/keys");
  assert.deepEqual(captured!.body, {
    code: "the-code",
    code_verifier: "the-verifier",
    code_challenge_method: "S256",
  });
});

test("exchangeCodeForKey: code vuoto e errori HTTP", async () => {
  assert.equal((await exchangeCodeForKey("", "v")).ok, false);
  const fetchImpl = (async () => new Response("nope", { status: 403 })) as unknown as typeof fetch;
  const res = await exchangeCodeForKey("c", "v", { fetchImpl });
  assert.equal(res.ok, false);
  assert.match(res.error ?? "", /403/);
});

test("startOAuthFlow: complete persiste la key se ok", async () => {
  const env = tmpEnv();
  const fetchImpl = (async () => new Response(JSON.stringify({ key: "sk-or-flow" }), { status: 200 })) as unknown as typeof fetch;
  const flow = startOAuthFlow(env, "http://localhost:8976/cb");
  assert.match(flow.authUrl, /^https:\/\/openrouter\.ai\/auth\?/);
  const res = await flow.complete("code123", { fetchImpl });
  assert.equal(res.ok, true);
  assert.equal(readOpenRouterCreds(env)?.apiKey, "sk-or-flow");
  assert.equal(readOpenRouterCreds(env)?.source, "oauth");
});

test("startOAuthFlow: persist:false non scrive su disco", async () => {
  const env = tmpEnv();
  const fetchImpl = (async () => new Response(JSON.stringify({ key: "sk-or-x" }), { status: 200 })) as unknown as typeof fetch;
  const flow = startOAuthFlow(env, "http://localhost/cb", { persist: false });
  await flow.complete("c", { fetchImpl });
  assert.equal(readOpenRouterCreds(env), null);
});


test("validateApiKey: ok estrae label e limite", async () => {
  const fetchImpl = (async (_url: string, init: RequestInit) => {
    const headers = init.headers as Record<string, string>;
    assert.equal(headers["authorization"], "Bearer sk-or-ok");
    return new Response(JSON.stringify({ data: { label: "my key", limit_remaining: 5.5, usage: 1.2 } }), { status: 200 });
  }) as unknown as typeof fetch;
  const res = await validateApiKey("sk-or-ok", { fetchImpl });
  assert.equal(res.ok, true);
  assert.equal(res.label, "my key");
  assert.equal(res.limitRemaining, 5.5);
  assert.equal(res.usage, 1.2);
});

test("validateApiKey: 401 => non valida; key vuota => errore", async () => {
  const fetchImpl = (async () => new Response("", { status: 401 })) as unknown as typeof fetch;
  const res = await validateApiKey("sk-or-bad", { fetchImpl });
  assert.equal(res.ok, false);
  assert.match(res.error ?? "", /non valida|autorizzata/);
  assert.equal((await validateApiKey("")).ok, false);
});

test("looksLikeApiKey: riconosce sk-or-... e rifiuta refusi", () => {
  assert.equal(looksLikeApiKey("sk-or-v1-abcdef123456"), true);
  assert.equal(looksLikeApiKey("  sk-or-abcdefgh  "), true);
  assert.equal(looksLikeApiKey("sk-or-"), false);
  assert.equal(looksLikeApiKey("nope"), false);
  assert.equal(looksLikeApiKey("sk-ant-123"), false);
});

test("saveManualApiKey: valida e salva se ok, rifiuta se invalida", async () => {
  const env = tmpEnv();
  const okFetch = (async () => new Response(JSON.stringify({ data: { label: "k" } }), { status: 200 })) as unknown as typeof fetch;
  const good = await saveManualApiKey(env, "sk-or-good", { fetchImpl: okFetch });
  assert.equal(good.saved, true);
  assert.equal(readOpenRouterCreds(env)?.apiKey, "sk-or-good");

  const env2 = tmpEnv();
  const badFetch = (async () => new Response("", { status: 401 })) as unknown as typeof fetch;
  const bad = await saveManualApiKey(env2, "sk-or-bad", { fetchImpl: badFetch });
  assert.equal(bad.saved, false);
  assert.equal(readOpenRouterCreds(env2), null);
});

test("saveManualApiKey: validate:false salta la rete", async () => {
  const env = tmpEnv();
  const res = await saveManualApiKey(env, "sk-or-skip", { validate: false });
  assert.equal(res.saved, true);
  assert.equal(readOpenRouterCreds(env)?.apiKey, "sk-or-skip");
});
