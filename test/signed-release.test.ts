import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { readFileSync, existsSync } from "node:fs";
import { verifyRelease, verifyPackage, fetchReleaseBytes, fetchSignedRelease, downloadVerifiedPackage } from "../src/core/signed-release.js";
import { NPM_REGISTRY_KEYS } from "../src/core/npm-registry-keys.js";

const keypair = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
const key = { keyid: "test-key", keytype: "ecdsa-sha2-nistp256", scheme: "ecdsa-sha2-nistp256", expires: null,
  key: keypair.publicKey.export({ type: "spki", format: "der" }).toString("base64") };
const keys = { keys: [key] };
const trust = { name: "gobidgroup-talos" as const, trustedKeys: [key] };
const archive = Buffer.from("fixture package archive");
const integrity = `sha512-${createHash("sha512").update(archive).digest("base64")}`;
const release = { name: "gobidgroup-talos", version: "0.2.0", dist: { integrity, signatures: [
  { keyid: key.keyid, sig: sign("sha256", Buffer.from(`gobidgroup-talos@0.2.0:${integrity}`), keypair.privateKey).toString("base64") },
] } };
const bytes = (value: unknown) => Buffer.from(JSON.stringify(value));

test("npm ECDSA proof binds the exact package, version and archive integrity", () => {
  assert.equal(verifyRelease(bytes(release), keys, trust).version, "0.2.0");
  verifyPackage(archive, verifyRelease(bytes(release), keys, trust));
  for (const change of [{ ...release, name: "@attacker/talos" }, { ...release, version: "0.3.0" },
    { ...release, version: "0.2.0\n" }, { ...release, dist: { ...release.dist, integrity: integrity.replace("sha512-", "sha256-") } }]) {
    assert.throws(() => verifyRelease(bytes(change), keys, trust));
  }
  assert.throws(() => verifyRelease(bytes(release), keys, { ...trust, version: "0.3.0" }));
  assert.throws(() => verifyPackage(Buffer.from("tampered"), release as any));
});

test("expired, untrusted and missing registry keys fail closed", () => {
  for (const wrong of [{ keys: [] }, {}, { keys: [{ ...key, expires: "2020-01-01" }] },
    { keys: [{ ...key, keyid: "different" }] }, { keys: [{ ...key, scheme: "unsupported" }] }]) {
    assert.throws(() => verifyRelease(bytes(release), wrong, trust));
  }
  assert.throws(() => verifyRelease(Buffer.alloc(70_000), keys, trust));
});

test("downloads obtain trust from npm, never the mirror, and verify before creating a local archive", async () => {
  const calls: string[] = [];
  const fakeFetch = (async (url, init) => {
    calls.push(String(url));
    assert.equal(init?.redirect, "error");
    assert.equal(new Headers(init?.headers).has("authorization"), false);
    if (String(url) === "https://registry.npmjs.org/-/npm/v1/keys") return Response.json(keys);
    if (String(url) === "https://registry.npmjs.org/gobidgroup-talos/0.2.0") return Response.json(release);
    if (String(url) === "https://gobidgroup.com/talos/releases/0.2.0/gobidgroup-talos-0.2.0.tgz") return new Response(archive);
    throw new Error(`Unexpected URL: ${url}`);
  }) as typeof fetch;
  const result = await downloadVerifiedPackage("0.2.0", { fetch: fakeFetch, ...trust });
  assert.deepEqual(readFileSync(result.path), archive);
  await result.dispose();
  assert.equal(existsSync(result.path), false);
  assert.equal(calls.length, 3);
  await assert.rejects(downloadVerifiedPackage("0.2.0", { fetch: (async (url, init) => String(url).endsWith(".tgz")
    ? new Response("altered archive") : fakeFetch(url, init)) as typeof fetch, ...trust }));
});

test("latest comes from npm and an unavailable or altered mirror falls back only to the signed npm archive", async () => {
  const calls: string[] = [];
  const fakeFetch = (async (url, init) => {
    const address = String(url); calls.push(address);
    assert.equal(init?.redirect, "error");
    assert.equal(new Headers(init?.headers).has("authorization"), false);
    if (address === "https://registry.npmjs.org/-/npm/v1/keys") return Response.json(keys);
    if (address === "https://registry.npmjs.org/gobidgroup-talos/latest" || address === "https://registry.npmjs.org/gobidgroup-talos/0.2.0") {
      return Response.json({ ...release, dist: { ...release.dist, tarball: "https://attacker.invalid/evil.tgz" } });
    }
    if (address === "https://gobidgroup.com/talos/releases/0.2.0/gobidgroup-talos-0.2.0.tgz") return new Response("tampered");
    if (address === "https://registry.npmjs.org/gobidgroup-talos/-/gobidgroup-talos-0.2.0.tgz") return new Response(archive);
    throw new Error(`Unexpected URL: ${address}`);
  }) as typeof fetch;
  assert.equal((await fetchSignedRelease("latest", { fetch: fakeFetch, ...trust })).version, "0.2.0");
  const downloaded = await downloadVerifiedPackage("0.2.0", { fetch: fakeFetch, ...trust });
  try { assert.deepEqual(readFileSync(downloaded.path), archive); } finally { await downloaded.dispose(); }
  assert.equal(calls.some(url => url.includes("attacker.invalid") || url.includes("gobidgroup.com/talos/releases/latest")), false);
});

test("registry metadata keeps JSON content negotiation instead of requesting a binary representation", async () => {
  const fakeFetch = (async (url, init) => {
    if (new Headers(init?.headers).get("accept") === "application/octet-stream") {
      return new Response("[object Object]", { headers: { "Content-Type": "application/octet-stream" } });
    }
    return Response.json(String(url).endsWith("/keys") ? keys : release);
  }) as typeof fetch;
  assert.equal((await fetchSignedRelease("latest", { fetch: fakeFetch, ...trust })).version, "0.2.0");
  assert.equal((await fetchSignedRelease("0.2.0", { fetch: fakeFetch, ...trust })).version, "0.2.0");
});

test("malformed versions and oversized or stalled responses cannot trigger installation", async () => {
  await assert.rejects(fetchSignedRelease("../../admin"));
  await assert.rejects(fetchReleaseBytes("https://test.invalid", 10, { fetch: (async () => new Response("12345678901")) as typeof fetch }));
  await assert.rejects(fetchReleaseBytes("https://test.invalid", 10, { timeoutMs: 5, fetch: ((_url, init) =>
    new Promise((_resolve, reject) => init?.signal?.addEventListener("abort", () => reject(new Error("aborted"))))) as typeof fetch }));
});

test("a signing key offered only by the registry channel is never trusted", async () => {
  assert.throws(() => verifyRelease(bytes(release), keys, { name: "gobidgroup-talos" }));
  assert.throws(() => verifyRelease(bytes(release), keys, { name: "gobidgroup-talos", trustedKeys: [{ ...key, expires: "2020-01-01" }] }));
  const official = { ...NPM_REGISTRY_KEYS[0]!, keytype: "ecdsa-sha2-nistp256", scheme: "ecdsa-sha2-nistp256" };
  const impostor = { ...key, keyid: official.keyid };
  const forged = { ...release, dist: { ...release.dist, signatures: [{ ...release.dist.signatures[0]!, keyid: official.keyid }] } };
  assert.throws(() => verifyRelease(bytes(forged), { keys: [impostor] }, { name: "gobidgroup-talos" }));
  assert.throws(() => verifyRelease(bytes(forged), { keys: [impostor, official] }, { name: "gobidgroup-talos" }));
  const calls: string[] = [];
  await assert.rejects(downloadVerifiedPackage("0.2.0", { name: "gobidgroup-talos", fetch: (async url => {
    calls.push(String(url));
    return String(url).endsWith(".tgz") ? new Response(archive) : Response.json(String(url).endsWith("/keys") ? keys : release);
  }) as typeof fetch }));
  assert.equal(calls.some(url => url.endsWith(".tgz")), false);
});

test("the pinned npm key verifies a published Talos release and nothing else", () => {
  const current = { ...NPM_REGISTRY_KEYS[0]!, keytype: "ecdsa-sha2-nistp256", scheme: "ecdsa-sha2-nistp256" };
  const retired = { expires: "2025-01-29T00:00:00.000Z", keyid: "SHA256:jl3bwswu80PjjokCgh0o2w5c2U4LhQAE57gj9cz1kzA", keytype: "ecdsa-sha2-nistp256", scheme: "ecdsa-sha2-nistp256",
    key: "MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAE1Olb3zMAFFxXKHiIkQO5cJ3Yhl5i6UPp+IhuteBJbuHcA5UogKo0EWtlWwW6KSaKoTNEYL7JlCQiVnkhBktUgg==" };
  const published = { name: "gobidgroup-talos", version: "0.1.20", dist: {
    integrity: "sha512-yS7xNkXZy+wQPi1hsNy9pRQ7mmvLie+oqa2TKeSKE2ktrtDSFUcWFxgRqAD73RRwh2Tvv9qYcbdKMddJvgelaA==",
    signatures: [{ keyid: current.keyid, sig: "MEYCIQDy3PpMjEnI+mMpVccyUJFzbYzkYhno4BNi2aQg4ADofgIhAPy0/uey1VwjVN/h5lwkwovRi1KcgnrbaqjnM5BKhJRj" }] } };
  assert.equal(verifyRelease(bytes(published), { keys: [retired, current] }, { name: "gobidgroup-talos" }).version, "0.1.20");
  assert.throws(() => verifyRelease(bytes({ ...published, version: "0.1.21" }), { keys: [retired, current] }, { name: "gobidgroup-talos" }));
  assert.throws(() => verifyRelease(bytes(published), { keys: [retired] }, { name: "gobidgroup-talos" }));
});
