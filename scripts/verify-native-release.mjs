import { createHash, createPublicKey, verify } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

try {
  const args = process.argv.slice(2);
  if (![1, 3].includes(args.length) || args.length === 3 && args[1] !== "--public-key") throw new Error("Usage: node scripts/verify-native-release.mjs manifest.json [--public-key trusted-key.pem]");
  const file = resolve(args[0]), root = dirname(file);
  if (statSync(file).size > 16384) throw new Error("Manifest too large");
  const bytes = readFileSync(file), manifest = JSON.parse(bytes.toString("utf8"));
  const targets = ["linux-x64", "linux-arm64", "darwin-x64", "darwin-arm64", "windows-x64", "windows-arm64"];
  if (manifest.format !== 1 || manifest.name !== "talos" || !/^\d+\.\d+\.\d+$/.test(manifest.version) || !targets.includes(manifest.target)) throw new Error("Invalid native manifest");
  if (manifest.archive?.file !== `talos-v${manifest.version}-${manifest.target}.tar.gz`
    || manifest.executable?.file !== (manifest.target.startsWith("windows-") ? "talos.exe" : "talos")) throw new Error("Invalid archive or executable identity");
  function check(path, expected) {
    if (!/^[a-f0-9]{64}$/.test(expected.sha256) || !Number.isSafeInteger(expected.size) || expected.size < 1 || expected.size > 2_147_483_648) throw new Error("Invalid native digest metadata");
    const data = readFileSync(path);
    if (data.length !== expected.size || createHash("sha256").update(data).digest("hex") !== expected.sha256) throw new Error("Native artifact integrity mismatch: " + expected.file);
  }
  if (args.length === 3) {
    const key = createPublicKey(readFileSync(resolve(args[2])));
    const signature = readFileSync(file + ".sig", "utf8").trim();
    if (key.asymmetricKeyType !== "ed25519" || !/^[A-Za-z0-9+/]{86}==$/.test(signature) || !verify(null, bytes, key, Buffer.from(signature, "base64"))) throw new Error("Native manifest signature rejected");
  }
  check(join(root, manifest.archive.file), manifest.archive);
  const executable = join(root, manifest.target, manifest.executable.file);
  if (existsSync(executable)) check(executable, manifest.executable);
  console.log(`PASS: ${manifest.target} integrity${args.length === 3 ? " and trusted Ed25519 signature" : " (publisher signature not checked)"}`);
} catch (error) { console.error(String(error instanceof Error ? error.message : error)); process.exitCode = 1; }
