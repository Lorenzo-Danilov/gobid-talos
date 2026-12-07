import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { readFileSync, existsSync } from "node:fs";
import { verifyRelease, verifyPackage, fetchReleaseBytes, fetchSignedRelease, downloadVerifiedPackage } from "../src/core/signed-release.js";

const keypair = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
const key = { keyid: "test-key", keytype: "ecdsa-sha2-nistp256", scheme: "ecdsa-sha2-nistp256", expires: null,
  key: keypair.publicKey.export({ type: "spki", format: "der" }).toString("base64") };
const keys = { keys: [key] };
const archive = Buffer.from("fixture package archive");
const integrity = `sha512-${createHash("sha512").update(archive).digest("base64")}`;
const release = { name: "@gobidgroup/talos", version: "0.2.0", dist: { integrity, signatures: [
  { keyid: key.keyid, sig: sign("sha256", Buffer.from(`@gobidgroup/talos@0.2.0:${integrity}`), keypair.privateKey).toString("base64") },
] } };
const bytes = (value: unknown) => Buffer.from(JSON.stringify(value));

test("npm ECDSA proof binds the exact package, version and archive integrity", () => {
  assert.equal(verifyRelease(bytes(release), keys).version, "0.2.0");
  verifyPackage(archive, verifyRelease(bytes(release), keys));
  for (const change of [{ ...release, name: "@attacker/talos" }, { ...release, version: "0.3.0" },
    { ...release, version: "0.2.0\n" }, { ...release, dist: { ...release.dist, integrity: integrity.replace("sha512-", "sha256-") } }]) {
    assert.throws(() => verifyRelease(bytes(change), keys));
  }
  assert.throws(() => verifyRelease(bytes(release), keys, { version: "0.3.0" }));
  assert.throws(() => verifyPackage(Buffer.from("tampered"), release as any));
});

test("expired, untrusted and missing registry keys fail closed", () => {
  for (const wrong of [{ keys: [] }, {}, { keys: [{ ...key, expires: "2020-01-01" }] },
    { keys: [{ ...key, keyid: "different" }] }, { keys: [{ ...key, scheme: "unsupported" }] }]) {
    assert.throws(() => verifyRelease(bytes(release), wrong));
  }
  assert.throws(() => verifyRelease(Buffer.alloc(70_000), keys));
});

test("downloads obtain trust from npm, never the mirror, and verify before creating a local archive", async () => {
  const calls: string[] = [];
  const fakeFetch = (async (url, init) => {
    calls.push(String(url));
    assert.equal(init?.redirect, "error");
    assert.equal(new Headers(init?.headers).has("authorization"), false);
    if (String(url) === "https://registry.npmjs.org/-/npm/v1/keys") return Response.json(keys);
    if (String(url) === "https://registry.npmjs.org/@gobidgroup%2ftalos/0.2.0") return Response.json(release);
    if (String(url) === "https://gobidgroup.com/talos/releases/0.2.0/gobidgroup-talos-0.2.0.tgz") return new Response(archive);
    throw new Error(`Unexpected URL: ${url}`);
  }) as typeof fetch;
  const result = await downloadVerifiedPackage("0.2.0", { fetch: fakeFetch });
  assert.deepEqual(readFileSync(result.path), archive);
  await result.dispose();
  assert.equal(existsSync(result.path), false);
  assert.equal(calls.length, 3);
  await assert.rejects(downloadVerifiedPackage("0.2.0", { fetch: (async (url, init) => String(url).endsWith(".tgz")
    ? new Response("altered archive") : fakeFetch(url, init)) as typeof fetch }));
});

test("latest comes from npm and an unavailable or altered mirror falls back only to the signed npm archive", async () => {
  const calls: string[] = [];
  const fakeFetch = (async (url, init) => {
    const address = String(url); calls.push(address);
    assert.equal(init?.redirect, "error");
    assert.equal(new Headers(init?.headers).has("authorization"), false);
    if (address === "https://registry.npmjs.org/-/npm/v1/keys") return Response.json(keys);
    if (address === "https://registry.npmjs.org/@gobidgroup%2ftalos/latest" || address === "https://registry.npmjs.org/@gobidgroup%2ftalos/0.2.0") {
      return Response.json({ ...release, dist: { ...release.dist, tarball: "https://attacker.invalid/evil.tgz" } });
    }
    if (address === "https://gobidgroup.com/talos/releases/0.2.0/gobidgroup-talos-0.2.0.tgz") return new Response("tampered");
    if (address === "https://registry.npmjs.org/@gobidgroup/talos/-/talos-0.2.0.tgz") return new Response(archive);
    throw new Error(`Unexpected URL: ${address}`);
  }) as typeof fetch;
  assert.equal((await fetchSignedRelease("latest", { fetch: fakeFetch })).version, "0.2.0");
  const downloaded = await downloadVerifiedPackage("0.2.0", { fetch: fakeFetch });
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
  assert.equal((await fetchSignedRelease("latest", { fetch: fakeFetch })).version, "0.2.0");
  assert.equal((await fetchSignedRelease("0.2.0", { fetch: fakeFetch })).version, "0.2.0");
});

test("malformed versions and oversized or stalled responses cannot trigger installation", async () => {
  await assert.rejects(fetchSignedRelease("../../admin"));
  await assert.rejects(fetchReleaseBytes("https://test.invalid", 10, { fetch: (async () => new Response("12345678901")) as typeof fetch }));
  await assert.rejects(fetchReleaseBytes("https://test.invalid", 10, { timeoutMs: 5, fetch: ((_url, init) =>
    new Promise((_resolve, reject) => init?.signal?.addEventListener("abort", () => reject(new Error("aborted"))))) as typeof fetch }));
});
