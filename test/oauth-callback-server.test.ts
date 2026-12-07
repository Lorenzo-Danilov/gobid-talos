import { test } from "node:test";
import assert from "node:assert/strict";
import { startCallbackServer } from "../src/providers/oauth-callback-server.js";

async function hit(url: string): Promise<{ status: number; body: string }> {
  const res = await fetch(url);
  const body = await res.text();
  return { status: res.status, body };
}

test("startCallbackServer: bind su loopback con porta effimera e redirectUri coerente", async () => {
  const server = await startCallbackServer();
  try {
    assert.equal(server.host, "127.0.0.1");
    assert.ok(server.port > 0);
    assert.equal(server.path, "/callback");
    assert.equal(server.redirectUri, `http://127.0.0.1:${server.port}/callback`);
  } finally {
    await server.close();
  }
});

test("waitForCode: cattura il code dalla query e mostra pagina di successo", async () => {
  const server = await startCallbackServer();
  const wait = server.waitForCode({ timeoutMs: 3000 });
  const { status, body } = await hit(`${server.redirectUri}?code=abc123&state=xyz`);
  assert.equal(status, 200);
  assert.match(body, /Autorizzazione completata/);
  const result = await wait;
  assert.equal(result.code, "abc123");
  assert.equal(result.state, "xyz");
  assert.equal(result.error, undefined);
});

test("waitForCode: redirect con error produce risultato di errore e pagina 400", async () => {
  const server = await startCallbackServer();
  const wait = server.waitForCode({ timeoutMs: 3000 });
  const { status, body } = await hit(
    `${server.redirectUri}?error=access_denied&error_description=utente%20ha%20rifiutato`,
  );
  assert.equal(status, 400);
  assert.match(body, /non riuscita/i);
  const result = await wait;
  assert.equal(result.error, "access_denied");
  assert.equal(result.errorDescription, "utente ha rifiutato");
  assert.equal(result.code, undefined);
});

test("expectedState: state che non combacia diventa errore state_mismatch", async () => {
  const server = await startCallbackServer({ expectedState: "good" });
  const wait = server.waitForCode({ timeoutMs: 3000 });
  const { status } = await hit(`${server.redirectUri}?code=zzz&state=bad`);
  assert.equal(status, 400);
  const result = await wait;
  assert.equal(result.error, "state_mismatch");
  assert.equal(result.code, undefined);
});

test("path non corrispondente => 404, non risolve l'attesa", async () => {
  const server = await startCallbackServer();
  try {
    const { status } = await hit(`http://127.0.0.1:${server.port}/altro`);
    assert.equal(status, 404);
  } finally {
    await server.close();
  }
});

test("favicon.ico => 204 senza disturbare il flusso", async () => {
  const server = await startCallbackServer();
  try {
    const res = await fetch(`http://127.0.0.1:${server.port}/favicon.ico`);
    await res.text();
    assert.equal(res.status, 204);
  } finally {
    await server.close();
  }
});

test("path custom: callback su path personalizzato", async () => {
  const server = await startCallbackServer({ path: "/oauth/cb" });
  assert.equal(server.redirectUri, `http://127.0.0.1:${server.port}/oauth/cb`);
  const wait = server.waitForCode({ timeoutMs: 3000 });
  await hit(`${server.redirectUri}?code=ok`);
  const result = await wait;
  assert.equal(result.code, "ok");
});

test("waitForCode: timeout rigetta se nessun callback arriva", async () => {
  const server = await startCallbackServer();
  await assert.rejects(server.waitForCode({ timeoutMs: 80 }), /timeout/);
});

test("waitForCode: AbortSignal annulla l'attesa", async () => {
  const server = await startCallbackServer();
  const ac = new AbortController();
  const wait = server.waitForCode({ signal: ac.signal });
  setTimeout(() => ac.abort(), 30);
  await assert.rejects(wait, /annullato/);
});

test("waitForCode: signal gia' abortito rigetta subito", async () => {
  const server = await startCallbackServer();
  const ac = new AbortController();
  ac.abort();
  await assert.rejects(server.waitForCode({ signal: ac.signal }), /annullato/);
});

test("callback gia' arrivato prima di waitForCode viene comunque consegnato", async () => {
  const server = await startCallbackServer();
  await hit(`${server.redirectUri}?code=early`);
  await new Promise((r) => setTimeout(r, 20));
  const result = await server.waitForCode({ timeoutMs: 1000 });
  assert.equal(result.code, "early");
});
