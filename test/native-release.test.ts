import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

test("native artifact verification refuses tampering, forged signatures and manifest traversal", t => {
  const root = mkdtempSync(join(tmpdir(), "native-manifest-")); t.after(() => rmSync(root, { recursive: true, force: true }));
  const archive = Buffer.from("fixture archive bytes"), executable = Buffer.from("fixture executable bytes");
  const metadata = (file: string, data: Buffer) => ({ file, size: data.length, sha256: createHash("sha256").update(data).digest("hex") });
  const manifest = { format: 1, name: "talos", version: "0.1.14", target: "linux-x64", archive: metadata("talos-v0.1.14-linux-x64.tar.gz", archive), executable: metadata("talos", executable) };
  const file = join(root, "release.manifest.json"), bytes = Buffer.from(JSON.stringify(manifest));
  mkdirSync(join(root, "linux-x64")); writeFileSync(join(root, manifest.archive.file), archive); writeFileSync(join(root, "linux-x64", "talos"), executable); writeFileSync(file, bytes);
  const keys = generateKeyPairSync("ed25519"), keyFile = join(root, "trusted.pem");
  writeFileSync(keyFile, keys.publicKey.export({ type: "spki", format: "pem" })); writeFileSync(file + ".sig", sign(null, bytes, keys.privateKey).toString("base64"));
  const verify = (...args: string[]) => spawnSync("node", [fileURLToPath(new URL("../scripts/verify-native-release.mjs", import.meta.url)), file, ...args], { encoding: "utf8", timeout: 5000 });
  const valid = verify("--public-key", keyFile); assert.equal(valid.status, 0, valid.stderr); assert.match(valid.stdout, /trusted Ed25519 signature/);
  assert.equal(verify().status, 0);
  writeFileSync(join(root, manifest.archive.file), "tampered"); assert.equal(verify("--public-key", keyFile).status, 1);
  writeFileSync(join(root, manifest.archive.file), archive);
  writeFileSync(file + ".sig", Buffer.alloc(64).toString("base64")); assert.equal(verify("--public-key", keyFile).status, 1);
  writeFileSync(file, JSON.stringify({ ...manifest, archive: { ...manifest.archive, file: "../outside.tar.gz" } }));
  const traversal = verify(); assert.equal(traversal.status, 1); assert.match(traversal.stderr, /identity/);
});
