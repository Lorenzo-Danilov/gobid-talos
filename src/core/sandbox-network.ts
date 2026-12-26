import { closeSync, mkdtempSync, openSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ToolContext } from "./types.js";
import { sandboxPolicy, sandboxProcess } from "./sandbox.js";
import { deniedDomain, filtersNetwork, proxyRules } from "./denied-domains.js";
import { sandboxNetworkSeccomp } from "./sandbox-network-seccomp.js";
import { startSandboxNetworkProxy } from "./sandbox-network-proxy.js";
import { startSandboxNetworkBridge } from "./sandbox-network-bridge.js";
import { helperRuntimeEnv } from "../distribution/native-runtime.js";
import { recordDeniedSandboxHost, sessionSandboxHosts } from "./sandbox-network-requests.js";

export async function prepareSandboxProcess(command: string, args: readonly string[], ctx: Pick<ToolContext, "cwd" | "env" | "fsRoots" | "isolatedEnvironment" | "readOnlyFsRoots"> & { signal?: AbortSignal },
  options: { escape?: boolean; force?: boolean; readOnlyPaths?: readonly string[]; readWriteFiles?: readonly string[]; grantReadPaths?: readonly string[] } = {}): Promise<ReturnType<typeof sandboxProcess> & { extraFds: readonly number[] }> {
  const policy = sandboxPolicy(ctx.env);
  if (!policy.enabled || !filtersNetwork(policy) || options.force || options.escape) return { ...sandboxProcess(command, args, ctx, options), extraFds: [] };
  if (!policy.network && process.platform !== "linux") return { ...sandboxProcess(command, args, ctx, options), extraFds: [] };
  if (process.platform !== "linux") throw new Error("Allowlist di rete sandbox disponibile soltanto su Linux/WSL; nessun ripiego con rete libera");
  ctx.signal?.throwIfAborted();
  const filter = sandboxNetworkSeccomp(), directory = mkdtempSync(join(tmpdir(), "talos-network-"));
  let proxy: Awaited<ReturnType<typeof startSandboxNetworkProxy>> | undefined, bridge: ReturnType<typeof startSandboxNetworkBridge> | undefined, wrapper: ReturnType<typeof sandboxProcess> | undefined, fd: number | undefined, cleaned = false;
  const cleanup = () => {
    if (cleaned) return; cleaned = true;
    if (fd !== undefined) { closeSync(fd); fd = undefined; }
    bridge?.close(); wrapper?.cleanup();
    void (proxy?.close() ?? Promise.resolve()).finally(() => rmSync(directory, { recursive: true, force: true })).catch(() => {});
  };
  try {
    proxy = await startSandboxNetworkProxy(join(directory, "proxy.sock"), proxyRules(policy, sessionSandboxHosts()),
      policy.network && policy.allowedDomains ? { onDenied: host => { if (!deniedDomain(policy.deniedDomains, host)) recordDeniedSandboxHost(host); } } : {});
    ctx.signal?.throwIfAborted(); bridge = startSandboxNetworkBridge(proxy.socketPath, directory);
    const filterFile = join(directory, "network.bpf"); writeFileSync(filterFile, filter, { mode: 0o600 }); fd = openSync(filterFile, "r");
    wrapper = sandboxProcess(process.execPath, [bridge.script, command, ...args], { ...ctx, env: helperRuntimeEnv(ctx.env ?? process.env) }, { ...options, networkBridge: true, readOnlyPaths: [...options.readOnlyPaths ?? [], ...bridge.paths] });
    ctx.signal?.throwIfAborted();
    return { ...wrapper, args: ["--seccomp", "3", ...wrapper.args], extraFds: [fd], cleanup };
  } catch (error) { cleanup(); throw error; }
}
