import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  orchestrateOAuth,
  type OrchestratorCallbackServer,
  type OrchestratorCallbackResult,
  type StartCallbackServer,
  type OpenBrowser,
  type OrchestratorEvent,
} from "../src/providers/oauth-orchestrator.js";
import type { PkceChallenge } from "../src/providers/openrouter-auth.js";

function tmpEnv(): NodeJS.ProcessEnv {
  const dir = mkdtempSync(join(tmpdir(), "or-orch-"));
  return { TALOS_OPENROUTER_CREDS_FILE: join(dir, "openrouter.json") } as NodeJS.ProcessEnv;
}

function fixedRand(byte = 7): (n: number) => Buffer {
  return (n: number) => Buffer.alloc(n, byte);
}

function makeBuildAuthUrl(seen: { redirectUri?: string; challenge?: PkceChallenge }) {
  return (redirectUri: string, challenge: PkceChallenge): string => {
    seen.redirectUri = redirectUri;
    seen.challenge = challenge;
    return `https://openrouter.ai/auth?callback_url=${encodeURIComponent(redirectUri)}&code_challenge=${challenge.codeChallenge}`;
  };
}

function makeFakeServer(behavior: {
  result?: OrchestratorCallbackResult;
  waitImpl?: (opts?: { timeoutMs?: number; signal?: AbortSignal }) => Promise<OrchestratorCallbackResult>;
  redirectUri?: string;
}): { start: StartCallbackServer; closes: () => number; created: () => number } {
  let closeCount = 0;
  let createdCount = 0;
  const start: StartCallbackServer = async () => {
    createdCount++;
    const server: OrchestratorCallbackServer = {
      redirectUri: behavior.redirectUri ?? "http://127.0.0.1:8976/callback",
      port: 8976,
      host: "127.0.0.1",
      path: "/callback",
      waitForCode: behavior.waitImpl
        ? behavior.waitImpl
        : async () => behavior.result ?? { code: "the-code" },
      close: () => {
        closeCount++;
      },
    };
    return server;
  };
  return { start, closes: () => closeCount, created: () => createdCount };
}

function fetchOk(key = "sk-or-orchestrated"): typeof fetch {
  return (async () =>
    new Response(JSON.stringify({ key }), {
      status: 200,
      headers: { "content-type": "application/json" },
    })) as unknown as typeof fetch;
}

function fetchErr(status = 400, body = "bad request"): typeof fetch {
  return (async () => new Response(body, { status })) as unknown as typeof fetch;
}


test("happy path: server -> url -> browser -> code -> exchange -> persist", async () => {
  const env = tmpEnv();
  const seen: { redirectUri?: string; challenge?: PkceChallenge } = {};
  const srv = makeFakeServer({ result: { code: "abc123" } });
  const opened: string[] = [];
  const openBrowser: OpenBrowser = async (url) => {
    opened.push(url);
    return { opened: true };
  };
  const phases: string[] = [];

  const res = await orchestrateOAuth(env, {
    startServer: srv.start,
    buildAuthUrl: makeBuildAuthUrl(seen),
    openBrowser,
    rand: fixedRand(),
    fetchImpl: fetchOk("sk-or-happy"),
    onEvent: (ev: OrchestratorEvent) => phases.push(ev.phase),
  });

  assert.equal(res.ok, true);
  assert.equal(res.apiKey, "sk-or-happy");
  assert.equal(res.browserOpened, true);
  assert.equal(seen.redirectUri, "http://127.0.0.1:8976/callback");
  assert.ok(res.authUrl?.includes("openrouter.ai/auth"));
  assert.equal(opened[0], res.authUrl);
  assert.equal(srv.closes(), 1);
  assert.deepEqual(phases, [
    "server_started",
    "url_built",
    "browser_opened",
    "awaiting_code",
    "code_received",
    "server_closed",
    "exchanging",
    "done",
  ]);
  const credsFile = String(env["TALOS_OPENROUTER_CREDS_FILE"]);
  assert.ok(existsSync(credsFile));
  const saved = JSON.parse(readFileSync(credsFile, "utf8"));
  assert.equal(saved.apiKey, "sk-or-happy");
  assert.equal(saved.source, "oauth");
});

test("senza openBrowser: fallback manuale, flusso comunque completo", async () => {
  const env = tmpEnv();
  const srv = makeFakeServer({ result: { code: "x" } });
  const phases: string[] = [];
  const res = await orchestrateOAuth(env, {
    startServer: srv.start,
    buildAuthUrl: makeBuildAuthUrl({}),
    rand: fixedRand(),
    fetchImpl: fetchOk(),
    onEvent: (ev) => phases.push(ev.phase),
  });
  assert.equal(res.ok, true);
  assert.equal(res.browserOpened, false);
  assert.ok(phases.includes("browser_failed"));
  assert.ok(res.authUrl);
});

test("browser fallisce: flusso prosegue (best-effort)", async () => {
  const env = tmpEnv();
  const srv = makeFakeServer({ result: { code: "x" } });
  const openBrowser: OpenBrowser = async () => ({ opened: false, error: "no display" });
  const res = await orchestrateOAuth(env, {
    startServer: srv.start,
    buildAuthUrl: makeBuildAuthUrl({}),
    openBrowser,
    rand: fixedRand(),
    fetchImpl: fetchOk(),
  });
  assert.equal(res.ok, true);
  assert.equal(res.browserOpened, false);
});

test("openBrowser che lancia non rompe il flusso", async () => {
  const env = tmpEnv();
  const srv = makeFakeServer({ result: { code: "x" } });
  const openBrowser: OpenBrowser = async () => {
    throw new Error("spawn fallito");
  };
  const res = await orchestrateOAuth(env, {
    startServer: srv.start,
    buildAuthUrl: makeBuildAuthUrl({}),
    openBrowser,
    rand: fixedRand(),
    fetchImpl: fetchOk(),
  });
  assert.equal(res.ok, true);
  assert.equal(srv.closes(), 1);
});


test("callback access_denied: errorKind=callback, server chiuso", async () => {
  const env = tmpEnv();
  const srv = makeFakeServer({
    result: { error: "access_denied", errorDescription: "utente ha rifiutato" },
  });
  const res = await orchestrateOAuth(env, {
    startServer: srv.start,
    buildAuthUrl: makeBuildAuthUrl({}),
    rand: fixedRand(),
    fetchImpl: fetchOk(),
  });
  assert.equal(res.ok, false);
  assert.equal(res.errorKind, "callback");
  assert.match(res.error ?? "", /access_denied/);
  assert.match(res.error ?? "", /rifiutato/);
  assert.equal(srv.closes(), 1);
});

test("callback senza code: errorKind=callback", async () => {
  const env = tmpEnv();
  const srv = makeFakeServer({ result: { code: "   " } });
  const res = await orchestrateOAuth(env, {
    startServer: srv.start,
    buildAuthUrl: makeBuildAuthUrl({}),
    rand: fixedRand(),
    fetchImpl: fetchOk(),
  });
  assert.equal(res.ok, false);
  assert.equal(res.errorKind, "callback");
  assert.equal(srv.closes(), 1);
});

test("waitForCode rigetta per timeout: errorKind=timeout", async () => {
  const env = tmpEnv();
  const srv = makeFakeServer({
    waitImpl: async () => {
      throw new Error("timeout: nessun code ricevuto (scaduto)");
    },
  });
  const res = await orchestrateOAuth(env, {
    startServer: srv.start,
    buildAuthUrl: makeBuildAuthUrl({}),
    rand: fixedRand(),
    fetchImpl: fetchOk(),
  });
  assert.equal(res.ok, false);
  assert.equal(res.errorKind, "timeout");
  assert.equal(srv.closes(), 1);
});

test("abort esterno prima dello start: errorKind=aborted, server mai creato", async () => {
  const env = tmpEnv();
  const srv = makeFakeServer({ result: { code: "x" } });
  const ac = new AbortController();
  ac.abort();
  const res = await orchestrateOAuth(env, {
    startServer: srv.start,
    buildAuthUrl: makeBuildAuthUrl({}),
    signal: ac.signal,
    rand: fixedRand(),
    fetchImpl: fetchOk(),
  });
  assert.equal(res.ok, false);
  assert.equal(res.errorKind, "aborted");
  assert.equal(srv.created(), 0);
});

test("abort durante waitForCode: errorKind=aborted, cleanup", async () => {
  const env = tmpEnv();
  const ac = new AbortController();
  const srv = makeFakeServer({
    waitImpl: async () => {
      ac.abort();
      throw new Error("the operation was aborted");
    },
  });
  const res = await orchestrateOAuth(env, {
    startServer: srv.start,
    buildAuthUrl: makeBuildAuthUrl({}),
    signal: ac.signal,
    rand: fixedRand(),
    fetchImpl: fetchOk(),
  });
  assert.equal(res.ok, false);
  assert.equal(res.errorKind, "aborted");
  assert.equal(srv.closes(), 1);
});


test("exchange fallisce: errorKind=exchange, niente persistenza", async () => {
  const env = tmpEnv();
  const srv = makeFakeServer({ result: { code: "abc" } });
  const res = await orchestrateOAuth(env, {
    startServer: srv.start,
    buildAuthUrl: makeBuildAuthUrl({}),
    rand: fixedRand(),
    fetchImpl: fetchErr(400, "invalid_grant"),
  });
  assert.equal(res.ok, false);
  assert.equal(res.errorKind, "exchange");
  assert.equal(srv.closes(), 1);
  assert.equal(existsSync(String(env["TALOS_OPENROUTER_CREDS_FILE"])), false);
});

test("startServer fallisce: errorKind=server, nessun close", async () => {
  const env = tmpEnv();
  let closes = 0;
  const start: StartCallbackServer = async () => {
    throw new Error("EADDRINUSE");
  };
  const res = await orchestrateOAuth(env, {
    startServer: start,
    buildAuthUrl: makeBuildAuthUrl({}),
    rand: fixedRand(),
    fetchImpl: fetchOk(),
  });
  assert.equal(res.ok, false);
  assert.equal(res.errorKind, "server");
  assert.match(res.error ?? "", /EADDRINUSE/);
  assert.equal(closes, 0);
});

test("persist=false: flusso ok ma niente file credenziali", async () => {
  const env = tmpEnv();
  const srv = makeFakeServer({ result: { code: "abc" } });
  const res = await orchestrateOAuth(env, {
    startServer: srv.start,
    buildAuthUrl: makeBuildAuthUrl({}),
    rand: fixedRand(),
    fetchImpl: fetchOk(),
    persist: false,
  });
  assert.equal(res.ok, true);
  assert.equal(existsSync(String(env["TALOS_OPENROUTER_CREDS_FILE"])), false);
});

test("onEvent difettoso non rompe il flusso", async () => {
  const env = tmpEnv();
  const srv = makeFakeServer({ result: { code: "abc" } });
  const res = await orchestrateOAuth(env, {
    startServer: srv.start,
    buildAuthUrl: makeBuildAuthUrl({}),
    rand: fixedRand(),
    fetchImpl: fetchOk(),
    onEvent: () => {
      throw new Error("UI rotta");
    },
  });
  assert.equal(res.ok, true);
});
