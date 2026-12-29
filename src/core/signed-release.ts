import { createHash, createPublicKey, verify } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { archiveName, registryArchivePath, TALOS_PACKAGE, type TalosPackageName } from "./package-names.js";
import { NPM_REGISTRY_KEYS, pinnedRegistryKey, type RegistryKey } from "./npm-registry-keys.js";

export const TALOS_DOWNLOAD_ORIGIN = "https://gobidgroup.com";
export const STABLE_VERSION = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
export interface SignedRelease {
  readonly name: TalosPackageName;
  readonly version: string;
  readonly dist: { readonly integrity: string; readonly signatures: readonly { keyid: string; sig: string }[] };
}

export function stableVersion(value: unknown): value is string {
  return typeof value === "string" && value.length <= 40 && STABLE_VERSION.exec(value)?.[0] === value;
}

export interface ReleaseTrust { readonly trustedKeys?: readonly RegistryKey[] }

export function verifyRelease(bytes: Uint8Array, registryKeys: unknown, options: { now?: number; version?: string; name?: TalosPackageName } & ReleaseTrust = {}): SignedRelease {
  if (bytes.length > 64 * 1024) throw new Error("Release metadata is too large.");
  const data = JSON.parse(Buffer.from(bytes).toString("utf8"));
  if (!data || data.name !== (options.name ?? TALOS_PACKAGE) || !stableVersion(data.version)
    || (options.version !== undefined && data.version !== options.version)) throw new Error("Unexpected release version.");
  if (typeof data.dist?.integrity !== "string" || !/^sha512-[A-Za-z0-9+/]{86}==$/.test(data.dist.integrity)
    || data.dist.integrity.length !== 95 || !Array.isArray(data.dist.signatures) || data.dist.signatures.length > 10) throw new Error("Invalid npm release signature.");
  const keys = (registryKeys as { keys?: unknown } | null)?.keys;
  if (!Array.isArray(keys) || keys.length > 30) throw new Error("Invalid npm signing keys.");
  const now = options.now ?? Date.now();
  const pinned = options.trustedKeys ?? NPM_REGISTRY_KEYS;
  const payload = Buffer.from(`${data.name}@${data.version}:${data.dist.integrity}`);
  for (const signature of data.dist.signatures) {
    if (typeof signature?.sig !== "string" || signature.sig.length > 256 || typeof signature.keyid !== "string") continue;
    for (const trusted of keys) {
      if (!trusted || trusted.keyid !== signature.keyid || trusted.keytype !== "ecdsa-sha2-nistp256"
        || trusted.scheme !== "ecdsa-sha2-nistp256" || typeof trusted.key !== "string" || trusted.key.length > 512
        || (trusted.expires !== null && !(Date.parse(trusted.expires) > now))
        || !pinnedRegistryKey(trusted, pinned, now)) continue;
      try {
        const key = createPublicKey({ key: Buffer.from(trusted.key, "base64"), format: "der", type: "spki" });
        if (key.asymmetricKeyType === "ec" && key.asymmetricKeyDetails?.namedCurve === "prime256v1"
          && verify("sha256", payload, key, Buffer.from(signature.sig, "base64"))) return data as SignedRelease;
      } catch { }
    }
  }
  throw new Error("The npm registry signature is invalid.");
}

export function verifyPackage(bytes: Uint8Array, release: SignedRelease): void {
  if (`sha512-${createHash("sha512").update(bytes).digest("base64")}` !== release.dist.integrity) {
    throw new Error("Release checksum does not match. Installation refused.");
  }
}

export async function fetchReleaseBytes(url: string, limit: number, options: { fetch?: typeof fetch; timeoutMs?: number } = {}): Promise<Buffer> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 20_000);
  try {
    const response = await (options.fetch ?? fetch)(url, { redirect: "error", signal: controller.signal, headers: { Accept: "*/*" } });
    if (!response.ok || !response.body) { await response.body?.cancel(); throw new Error("Release download is unavailable."); }
    if (Number(response.headers.get("content-length")) > limit) { await response.body.cancel(); throw new Error("Release download is too large."); }
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let length = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        length += value.length;
        if (length > limit) throw new Error("Release download is too large.");
        chunks.push(value);
      }
    } finally { await reader.cancel(); }
    return Buffer.concat(chunks);
  } finally { clearTimeout(timer); }
}

export async function fetchSignedRelease(version = "latest", options: { fetch?: typeof fetch; timeoutMs?: number; name?: TalosPackageName } & ReleaseTrust = {}): Promise<SignedRelease> {
  const name = options.name ?? TALOS_PACKAGE;
  if (version !== "latest" && !stableVersion(version)) throw new Error("Invalid Talos version.");
  const [metadata, keys] = await Promise.all([
    fetchReleaseBytes(`https://registry.npmjs.org/${name.replace("/", "%2f")}/${version}`, 64 * 1024, options),
    fetchReleaseBytes("https://registry.npmjs.org/-/npm/v1/keys", 64 * 1024, options),
  ]);
  return verifyRelease(metadata, JSON.parse(keys.toString("utf8")), { name, ...(version === "latest" ? {} : { version }), trustedKeys: options.trustedKeys });
}

export async function downloadVerifiedPackage(version: string, options: { fetch?: typeof fetch; name?: TalosPackageName } & ReleaseTrust = {}): Promise<{ path: string; dispose: () => Promise<void> }> {
  const release = await fetchSignedRelease(version, options);
  const filename = archiveName(release.name, release.version);
  let bytes: Buffer;
  try {
    bytes = await fetchReleaseBytes(`${TALOS_DOWNLOAD_ORIGIN}/talos/releases/${release.version}/${filename}`, 32 * 1024 * 1024, options);
    verifyPackage(bytes, release);
  } catch {
    bytes = await fetchReleaseBytes(`https://registry.npmjs.org/${registryArchivePath(release.name, release.version)}`, 32 * 1024 * 1024, options);
    verifyPackage(bytes, release);
  }
  const directory = await mkdtemp(join(tmpdir(), "talos-verified-"));
  const dispose = () => rm(directory, { recursive: true, force: true });
  try {
    const path = join(directory, filename);
    await writeFile(path, bytes, { flag: "wx", mode: 0o600 });
    return { path, dispose };
  } catch (error) { await dispose(); throw error; }
}
