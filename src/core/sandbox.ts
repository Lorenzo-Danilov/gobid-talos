import { startsInside } from "./path-inside.js";
import { sha256Hex } from "./sha256.js";
import { normalizeSandboxNetworkRules } from "./sandbox-network-policy.js";
import { filtersNetwork } from "./denied-domains.js";
import { assertSandboxExit, managedPolicy, withManagedSandbox } from "./managed-policy.js";
import { processEnvironment } from "./runtime-environment.js";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, realpathSync, rmSync, statSync } from "node:fs";
import { join, resolve, dirname } from "node:path";
import { tmpdir } from "node:os";
import { readConfigObject, updateConfigObject } from "./config-storage.js";
import { talosConfigDir, homeDirFromEnv } from "./env-paths.js";
import type { ToolContext } from "./types.js";

export interface SandboxPolicy { readonly allowedDomains?: readonly string[] | null; readonly deniedDomains?: readonly string[]; readonly allowedPorts?: readonly number[]; readonly allowPrivateNetwork?: boolean; readonly enabled: boolean; readonly network: boolean; readonly protectCredentials: boolean; readonly writePaths: readonly string[]; readonly denyReadPaths: readonly string[]; readonly askReadPaths?: readonly string[] }
function networkLimits(source: Pick<SandboxPolicy, "allowedDomains" | "deniedDomains" | "allowedPorts" | "allowPrivateNetwork">): Partial<SandboxPolicy> {
  if (source.allowedDomains == null && !source.deniedDomains?.length) return {};
  const { allowedDomains, ...rules } = normalizeSandboxNetworkRules({ ...source, allowedDomains: source.allowedDomains ?? [] });
  return { ...(source.allowedDomains == null ? {} : { allowedDomains }), ...rules };
}
const sandboxFile = (env: NodeJS.ProcessEnv) => join(talosConfigDir(env), "sandbox.json");
export function sandboxPolicy(env: NodeJS.ProcessEnv = process.env): SandboxPolicy {
  const stored = env["TALOS_NO_GLOBAL_CONFIG"] === "1" ? {} : readConfigObject(sandboxFile(env));
  const { allowedDomains, deniedDomains, allowedPorts, allowPrivateNetwork } = stored as Partial<SandboxPolicy>, network = networkLimits({ allowedDomains, deniedDomains, allowedPorts, allowPrivateNetwork });
  return withManagedSandbox<SandboxPolicy>(env, { ...network, enabled: env["TALOS_SANDBOX"] !== undefined ? /^(1|true|on)$/.test(env["TALOS_SANDBOX"]!) : stored["enabled"] === true,
    network: env["TALOS_SANDBOX_NETWORK"] !== undefined ? /^(1|true|on)$/.test(env["TALOS_SANDBOX_NETWORK"]!) : stored["network"] === true,
    protectCredentials: stored["protectCredentials"] !== false,
    writePaths: Array.isArray(stored["writePaths"]) ? (stored["writePaths"] as unknown[]).filter((value): value is string => typeof value === "string") : [],
    denyReadPaths: Array.isArray(stored["denyReadPaths"]) ? (stored["denyReadPaths"] as unknown[]).filter((value): value is string => typeof value === "string") : [],
    ...(Array.isArray(stored["askReadPaths"]) && stored["askReadPaths"].length ? { askReadPaths: (stored["askReadPaths"] as unknown[]).filter((value): value is string => typeof value === "string") } : {}) });
}
export function saveSandboxPolicy(env: NodeJS.ProcessEnv, policy: SandboxPolicy): void {
  if (typeof policy.enabled !== "boolean" || typeof policy.network !== "boolean" || typeof policy.protectCredentials !== "boolean"
    || [policy.writePaths, policy.denyReadPaths, policy.askReadPaths ?? []].some(paths => !Array.isArray(paths) || paths.length > 100 || paths.some(path => typeof path !== "string" || path.includes("\0")))) throw new Error("Policy sandbox non valida");
  const { allowedDomains, deniedDomains, allowedPorts, allowPrivateNetwork } = policy, network = networkLimits({ allowedDomains, deniedDomains, allowedPorts, allowPrivateNetwork });
  updateConfigObject(sandboxFile(env), () => ({ enabled: policy.enabled, network: policy.network, protectCredentials: policy.protectCredentials, writePaths: policy.writePaths, denyReadPaths: policy.denyReadPaths, ...(policy.askReadPaths?.length ? { askReadPaths: policy.askReadPaths } : {}), ...network }));
}
const locate = (path: string, cwd: string, env: NodeJS.ProcessEnv): string => resolve(cwd, path.replace(/^~(?=[\\/]|$)/, () => homeDirFromEnv(env)));
const existing = (paths: readonly string[], cwd: string, env: NodeJS.ProcessEnv): readonly string[] => paths.map(path => locate(path, cwd, env)).filter(existsSync).map(path => realpathSync(path));
export function sandboxAskPaths(policy: SandboxPolicy, cwd: string, env: NodeJS.ProcessEnv = process.env): readonly string[] {
  const configs = [talosConfigDir(env), talosConfigDir(process.env)].map(path => existsSync(path) ? realpathSync(path) : resolve(path));
  const paths = existing(policy.askReadPaths ?? [], cwd, env), closed = existing(managedPolicy(env).sandbox?.denyReadPaths ?? [], cwd, env);
  return [...new Set(paths)].filter(path => !statSync(path).isSocket() && !closed.some(rule => startsInside(rule, path)) && !configs.some(config => startsInside(config, path) || startsInside(path, config)));
}
export function sandboxFingerprint(env?: NodeJS.ProcessEnv): string { return sha256Hex(JSON.stringify(sandboxPolicy(env))).slice(0, 16); }
export function sandboxBackend(env: NodeJS.ProcessEnv = process.env): string | undefined {
  return process.platform === "linux" ? ["/usr/bin/bwrap", "/bin/bwrap", "/usr/local/bin/bwrap"].find(path => {
    if (!existsSync(path)) return false; const stat = statSync(path); return stat.isFile() && stat.uid === 0 && (stat.mode & 0o022) === 0;
  }) : process.platform === "darwin" && existsSync("/usr/bin/sandbox-exec") ? "/usr/bin/sandbox-exec" : undefined;
}
export function sandboxProcess(command: string, args: readonly string[], ctx: Pick<ToolContext, "cwd" | "env" | "fsRoots" | "isolatedEnvironment" | "readOnlyFsRoots">,
  options: { escape?: boolean; force?: boolean; readOnlyPaths?: readonly string[]; readWriteFiles?: readonly string[]; networkBridge?: boolean; grantReadPaths?: readonly string[] } = {}): { command: string; args: readonly string[]; env: NodeJS.ProcessEnv; cleanup(): void } {
  const env = processEnvironment(ctx.env, {}, ctx.isolatedEnvironment), policy = sandboxPolicy(ctx.env);
  if (options.escape) assertSandboxExit(ctx.env ?? process.env);
  if ((!policy.enabled && !options.force) || options.escape) return { command, args, env, cleanup: () => {} };
  if (policy.network && filtersNetwork(policy) && !options.force && !options.networkBridge) throw new Error("Allowlist di rete richiesta: usa la preparazione asincrona del sandbox");
  const backend = sandboxBackend(env); if (!backend) throw new Error("Sandbox richiesta ma backend non disponibile: installa bubblewrap su Linux/WSL oppure usa sandbox-exec su macOS. Nessuna esecuzione senza isolamento.");
  const homes = [...new Set([homeDirFromEnv(env), homeDirFromEnv(process.env)])], protectedPaths = policy.protectCredentials ? homes.flatMap(home => [".aws", ".ssh", ".gnupg", ".azure", ".kube", ".codex", ".claude", ".config/gcloud"].map(path => join(home, path))) : [];
  if (policy.protectCredentials) {
    protectedPaths.push(talosConfigDir(ctx.env ?? process.env), talosConfigDir(process.env), ...[env["XDG_RUNTIME_DIR"], env["SSH_AUTH_SOCK"], "/var/run/docker.sock", "/run/docker.sock", "/run/podman/podman.sock"].filter((value): value is string => !!value));
    for (const key of Object.keys(env)) if (/TOKEN|SECRET|PASSWORD|CREDENTIAL|API_KEY|AUTH_SOCK|NODE_OPTIONS|LD_PRELOAD|DYLD_/i.test(key)) delete env[key];
  }
  for (const key of Object.keys(env)) if (/^(?:NODE_OPTIONS|NODE_PATH|BASH_ENV|ENV)$|^LD_|^DYLD_/i.test(key)) delete env[key];
  const askPaths = sandboxAskPaths(policy, ctx.cwd, ctx.env ?? process.env), granted = askPaths.filter(path => options.grantReadPaths?.includes(path));
  const denied = [...new Set([...existing([...protectedPaths, ...policy.denyReadPaths], ctx.cwd, ctx.env ?? process.env), ...askPaths])];
  const stillDenied = denied.filter(path => !granted.includes(path) && granted.some(grant => startsInside(grant, path)));
  const writable = [...new Set([ctx.cwd, ...ctx.fsRoots ?? [], ...policy.writePaths.map(path => locate(path, ctx.cwd, ctx.env ?? process.env))].map(path => realpathSync(path)))];
  const controlFiles = (options.readWriteFiles ?? []).map(path => {
    if (!lstatSync(path).isFile()) throw new Error("Sandbox control path must be a regular file");
    return realpathSync(path);
  });
  const temporary = mkdtempSync(join(tmpdir(), "talos-sandbox-")), cleanup = () => { try { rmSync(temporary, { recursive: true, force: true }); } catch {} };
  const configuredWrites = policy.writePaths.map(path => locate(path, ctx.cwd, ctx.env ?? process.env));
  const repositories = writable.map(path => join(path, ".git")).filter(path => existsSync(path) && statSync(path).isDirectory() && !configuredWrites.some(allowed => startsInside(path, allowed)));
  if (process.platform === "darwin") {
    const quote = (value: string) => JSON.stringify(value), profile = `(version 1)(deny default)(allow process*)(allow sysctl-read)(allow file-read*)(allow file-write* ${writable.map(path => `(subpath ${quote(path)})`).join(" ")} ${controlFiles.map(path => `(literal ${quote(path)})`).join(" ")} (subpath ${quote(temporary)}))${repositories.length ? `(deny file-write* ${repositories.map(path => `(subpath ${quote(join(path, "hooks"))}) (literal ${quote(join(path, "config"))})`).join(" ")})` : ""}(deny file-read* ${denied.map(path => `(subpath ${quote(path)})`).join(" ")})${granted.length ? `(allow file-read* ${granted.map(path => `(subpath ${quote(path)})`).join(" ")})` : ""}${stillDenied.length ? `(deny file-read* ${stillDenied.map(path => `(subpath ${quote(path)})`).join(" ")})` : ""}${policy.network && !options.force && !options.networkBridge ? "(allow network*)" : "(deny network*)"}`;
    return { command: backend, args: ["-p", profile, command, ...args], env: { ...env, TMPDIR: temporary }, cleanup };
  }
  const flags = ["--die-with-parent", "--new-session", "--unshare-all", ...(policy.network && !options.force && !options.networkBridge ? ["--share-net"] : []), "--ro-bind", "/", "/", "--dev", "/dev", "--proc", "/proc", "--bind", temporary, "/tmp"];
  for (const path of writable) flags.push("--bind", path, path);
  const empty = join(temporary, ".empty");
  if (repositories.length) mkdirSync(empty);
  for (const path of repositories) {
    const hooks = join(path, "hooks"), config = join(path, "config");
    flags.push("--bind", path, path, "--ro-bind", existsSync(hooks) ? hooks : empty, hooks, ...(existsSync(config) ? ["--ro-bind", config, config] : []));
  }
  for (const path of controlFiles) flags.push("--dir", dirname(path), "--bind", path, path);
  const mask = (path: string) => lstatSync(path).isDirectory() ? ["--tmpfs", path] : ["--ro-bind", "/dev/null", path];
  for (const path of denied) if (!granted.includes(path)) flags.push(...mask(path));
  for (const path of granted) flags.push("--dir", dirname(path), "--ro-bind", path, path);
  for (const path of stillDenied) flags.push(...mask(path));
  for (const path of [...options.readOnlyPaths ?? [], ...ctx.readOnlyFsRoots ?? []]) { const actual = realpathSync(path); flags.push("--dir", dirname(actual), "--ro-bind", actual, actual); }
  return { command: backend, args: [...flags, "--chdir", realpathSync(ctx.cwd), "--", command, ...args], env: { ...env, TMPDIR: "/tmp" }, cleanup };
}
