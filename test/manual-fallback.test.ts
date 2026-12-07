import { test } from "node:test";
import assert from "node:assert/strict";
import {
  normalizeAuthCode,
  isLikelyAuthCode,
  buildManualInstructions,
  runManualCodeFallback,
  type ManualFallbackIo,
} from "../src/providers/openrouter-manual-fallback.js";
import type { ExchangeResult, OAuthFlow, PkceChallenge } from "../src/providers/openrouter-auth.js";

function fakeFlow(
  responder: (code: string) => ExchangeResult | Promise<ExchangeResult>,
  authUrl = "https://openrouter.ai/auth?callback_url=http%3A%2F%2Flocalhost%3A8976%2Fcallback&code_challenge=abc&code_challenge_method=S256",
): OAuthFlow & { readonly seen: string[] } {
  const seen: string[] = [];
  const challenge: PkceChallenge = { codeVerifier: "v", codeChallenge: "abc", method: "S256" };
  return {
    authUrl,
    challenge,
    seen,
    async complete(code: string): Promise<ExchangeResult> {
      seen.push(code);
      return responder(code);
    },
  };
}

function fakeIo(answers: (string | null)[]): ManualFallbackIo & { readonly printed: string[] } {
  const printed: string[] = [];
  let i = 0;
  return {
    printed,
    print(line: string) {
      printed.push(line);
    },
    async prompt(): Promise<string | null> {
      return i < answers.length ? answers[i++] : null;
    },
  };
}


test("normalizeAuthCode: estrae code da URL completo del callback", () => {
  assert.equal(
    normalizeAuthCode("http://localhost:8976/callback?code=ABC123def&state=xyz"),
    "ABC123def",
  );
});

test("normalizeAuthCode: estrae code da querystring nuda", () => {
  assert.equal(normalizeAuthCode("?code=tok_456&state=q"), "tok_456");
  assert.equal(normalizeAuthCode("code=tok_789"), "tok_789");
});

test("normalizeAuthCode: code nudo con spazi/virgolette/backtick attorno", () => {
  assert.equal(normalizeAuthCode("  ABC123  "), "ABC123");
  assert.equal(normalizeAuthCode('"ABC123"'), "ABC123");
  assert.equal(normalizeAuthCode("`ABC123`"), "ABC123");
  assert.equal(normalizeAuthCode("<https://x.io/cb?code=ZZ9>"), "ZZ9");
});

test("normalizeAuthCode: scarta residui dopo & o #, e input vuoto", () => {
  assert.equal(normalizeAuthCode("ABC123&foo=bar"), "ABC123");
  assert.equal(normalizeAuthCode("ABC123#frag"), "ABC123");
  assert.equal(normalizeAuthCode(""), "");
  assert.equal(normalizeAuthCode("   "), "");
});

test("normalizeAuthCode: URL senza code -> stringa vuota", () => {
  assert.equal(normalizeAuthCode("http://localhost:8976/callback?state=only"), "");
});


test("isLikelyAuthCode: accetta token url-safe ragionevoli", () => {
  assert.equal(isLikelyAuthCode("ABC123def-_.~"), true);
  assert.equal(isLikelyAuthCode("a".repeat(64)), true);
});

test("isLikelyAuthCode: rifiuta vuoto, troppo corto, spazi, caratteri illegali", () => {
  assert.equal(isLikelyAuthCode(""), false);
  assert.equal(isLikelyAuthCode("short"), false);
  assert.equal(isLikelyAuthCode("ha spazi qui"), false);
  assert.equal(isLikelyAuthCode("ABC123/illegal"), false);
  assert.equal(isLikelyAuthCode("a".repeat(513)), false);
});


test("buildManualInstructions: include il link e un passo per il code", () => {
  const url = "https://openrouter.ai/auth?x=1";
  const ins = buildManualInstructions(url);
  assert.equal(ins.authUrl, url);
  const text = ins.lines.join("\n");
  assert.ok(text.includes(url), "deve contenere l'authUrl");
  assert.ok(/code/i.test(text), "deve menzionare il code");
});

test("buildManualInstructions: mostra il reason quando fornito", () => {
  const ins = buildManualInstructions("https://x.io", "porta 8976 occupata");
  assert.ok(ins.lines.join("\n").includes("porta 8976 occupata"));
});


test("runManualCodeFallback: code valido al primo colpo -> ok", async () => {
  const flow = fakeFlow(() => ({ ok: true, apiKey: "sk-or-xyz" }));
  const io = fakeIo(["ABC123def"]);
  const res = await runManualCodeFallback(io, flow);
  assert.equal(res.ok, true);
  assert.equal(res.apiKey, "sk-or-xyz");
  assert.equal(res.attempts, 1);
  assert.deepEqual(flow.seen, ["ABC123def"]);
  assert.ok(io.printed.join("\n").includes(flow.authUrl));
});

test("runManualCodeFallback: estrae il code da un URL incollato", async () => {
  const flow = fakeFlow(() => ({ ok: true, apiKey: "sk-or-1" }));
  const io = fakeIo(["http://localhost:8976/callback?code=PASTED999&state=s"]);
  const res = await runManualCodeFallback(io, flow);
  assert.equal(res.ok, true);
  assert.deepEqual(flow.seen, ["PASTED999"]);
});

test("runManualCodeFallback: input invalido poi valido -> ritenta", async () => {
  const flow = fakeFlow(() => ({ ok: true, apiKey: "sk-or-ok" }));
  const io = fakeIo(["nope", "ABCDEF12345"]);
  const res = await runManualCodeFallback(io, flow);
  assert.equal(res.ok, true);
  assert.equal(res.attempts, 2);
  assert.deepEqual(flow.seen, ["ABCDEF12345"]);
});

test("runManualCodeFallback: scambio fallito poi riuscito -> ritenta", async () => {
  let n = 0;
  const flow = fakeFlow(() => (++n === 1 ? { ok: false, error: "scambio fallito (400)" } : { ok: true, apiKey: "sk-or-2" }));
  const io = fakeIo(["FIRSTCODE12", "SECONDCODE9"]);
  const res = await runManualCodeFallback(io, flow);
  assert.equal(res.ok, true);
  assert.equal(res.attempts, 2);
  assert.ok(io.printed.some((l) => l.includes("Scambio fallito")));
});

test("runManualCodeFallback: annullamento (prompt null) -> cancelled", async () => {
  const flow = fakeFlow(() => ({ ok: true, apiKey: "x" }));
  const io = fakeIo([null]);
  const res = await runManualCodeFallback(io, flow);
  assert.equal(res.ok, false);
  assert.equal(res.error, "cancelled");
  assert.equal(res.attempts, 0);
  assert.deepEqual(flow.seen, []);
});

test("runManualCodeFallback: tentativi esauriti -> exhausted con ultimo errore", async () => {
  const flow = fakeFlow(() => ({ ok: false, error: "scambio fallito (400)" }));
  const io = fakeIo(["AAAAAAAA11", "BBBBBBBB22"]);
  const res = await runManualCodeFallback(io, flow, { maxAttempts: 2 });
  assert.equal(res.ok, false);
  assert.equal(res.attempts, 2);
  assert.equal(res.error, "scambio fallito (400)");
});

test("runManualCodeFallback: complete che lancia non rompe il loop", async () => {
  let n = 0;
  const flow = fakeFlow(() => {
    if (++n === 1) throw new Error("network down");
    return { ok: true, apiKey: "sk-or-3" };
  });
  const io = fakeIo(["TRYONE1234", "TRYTWO5678"]);
  const res = await runManualCodeFallback(io, flow);
  assert.equal(res.ok, true);
  assert.equal(res.attempts, 2);
});
