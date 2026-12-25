import { readFileSync } from "node:fs";
import { createRequire, syncBuiltinESMExports } from "node:module";
import { ManagedPolicyError, managedPolicy } from "./managed-policy.js";
import { permissionGlob } from "./permission-glob.js";

type Tls = typeof import("node:tls");
type TlsOptions = import("node:tls").ConnectionOptions;
type ExtendedTls = Tls & { getCACertificates?(type: "default" | "system"): readonly string[] };

export interface CorporateTls {
  readonly ca: readonly string[];
  readonly systemCa: boolean;
  readonly identity?: { readonly cert: string; readonly key: string; readonly passphrase?: string };
  readonly identityHosts?: readonly string[];
}

const OWN_CREDENTIALS = ["secureContext", "ca", "cert", "key", "pfx"] as const;
let applied: string | undefined;
let restore: (() => void) | undefined;

function readPem(path: string): string {
  try { return readFileSync(path, "utf8"); }
  catch { throw new ManagedPolicyError(`Certificato non leggibile: ${path}`); }
}

export function corporateTls(env: NodeJS.ProcessEnv): CorporateTls | undefined {
  const managed = managedPolicy(env).network ?? {};
  const caFile = managed.caFile ?? env["TALOS_CA_FILE"], certFile = managed.clientCert ?? env["TALOS_CLIENT_CERT"], keyFile = managed.clientKey ?? env["TALOS_CLIENT_KEY"] ?? certFile;
  const systemCa = managed.systemCa ?? /^(1|true|yes|on)$/i.test(env["TALOS_SYSTEM_CA"] ?? "");
  const ownHosts = env["TALOS_CLIENT_CERT_HOSTS"]?.split(",").map(host => host.trim()).filter(Boolean), hosts = managed.clientCertHosts ?? (ownHosts?.length ? ownHosts : undefined);
  if (!caFile && !certFile && !systemCa) return undefined;
  const passphrase = env["TALOS_CLIENT_KEY_PASSPHRASE"];
  return { ca: caFile ? [readPem(caFile)] : [], systemCa,
    ...(certFile && keyFile ? { identity: { cert: readPem(certFile), key: readPem(keyFile), ...(passphrase ? { passphrase } : {}) } } : {}),
    ...(hosts ? { identityHosts: hosts } : {}) };
}

export function presentsIdentity(settings: CorporateTls, host: string | undefined): boolean {
  return Boolean(settings.identity) && (!settings.identityHosts || host !== undefined && settings.identityHosts.some(pattern => permissionGlob(pattern.toLowerCase(), host.toLowerCase())));
}

export function applyCorporateTls(env: NodeJS.ProcessEnv): void {
  const settings = corporateTls(env), fingerprint = settings && JSON.stringify(settings);
  if (fingerprint === applied) return;
  restore?.(); restore = undefined; applied = fingerprint;
  if (!settings) return;
  const load = createRequire(import.meta.url), tls = load("node:tls") as ExtendedTls;
  const ca = [...tls.getCACertificates?.("default") ?? tls.rootCertificates, ...(settings.systemCa ? tls.getCACertificates?.("system") ?? [] : []), ...settings.ca];
  const trusted = { ca }, identified = { ca, ...settings.identity };
  const context = (() => {
    try { return { trusted: tls.createSecureContext(trusted), identified: tls.createSecureContext(identified) }; }
    catch { applied = undefined; throw new ManagedPolicyError("Certificati aziendali non validi: controlla certificato, chiave e password della chiave"); }
  })();
  const connect = tls.connect, fetchBefore = globalThis.fetch;
  const secured = (options: TlsOptions): TlsOptions => OWN_CREDENTIALS.some(key => options[key] !== undefined) ? options
    : { ...options, secureContext: presentsIdentity(settings, options.servername || options.host) ? context.identified : context.trusted };
  const replace = (next: Tls["connect"]): void => { (tls as { connect: Tls["connect"] }).connect = next; syncBuiltinESMExports(); };
  replace(((...args: unknown[]) => (connect as (...values: unknown[]) => unknown)(
    ...args.map(value => value && typeof value === "object" ? secured(value as TlsOptions) : value))) as Tls["connect"]);
  if (process.versions["bun"]) globalThis.fetch = Object.assign((input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const host = new URL(input instanceof Request ? input.url : String(input)).hostname;
    return fetchBefore(input, { tls: presentsIdentity(settings, host) ? identified : trusted, ...init } as RequestInit);
  }, fetchBefore);
  restore = () => { replace(connect); globalThis.fetch = fetchBefore; };
}
