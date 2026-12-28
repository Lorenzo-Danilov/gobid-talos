import { AcpAuthRequiredError, type AcpTalosOpener } from "./session.js";
import type { AcpAuthMethod } from "./v2.js";
import { automationEnvironment } from "../core/automation-flows.js";
import { managedPolicy } from "../core/managed-policy.js";
import { tr } from "../tui/i18n.js";

export interface AcpHarnessDefaults {
  readonly env: NodeJS.ProcessEnv;
  readonly yolo: boolean;
  readonly model?: string;
  readonly effort?: string;
  readonly fsRoots?: readonly string[];
}

export function acpAuthMethods(): readonly AcpAuthMethod[] {
  return [{
    id: "talos-login",
    name: tr("Accedi con Talos", "Sign in with Talos"),
    description: tr("Apre Talos nel terminale per configurare un provider o fare /login", "Opens Talos in the terminal to set up a provider or run /login"),
    type: "terminal",
    args: ["--login"],
  }];
}

export async function hasConfiguredProvider(env: NodeJS.ProcessEnv): Promise<boolean> {
  const { applyStoredCredentials } = await import("../core/credentials.js");
  const { defaultRegistry } = await import("../providers/registry.js");
  try {
    return defaultRegistry(applyStoredCredentials(env)).list().length > 0;
  } catch {
    return false;
  }
}

export function acpHarnessOpener(defaults: AcpHarnessDefaults): AcpTalosOpener {
  return async (request, io) => {
    const env = { ...automationEnvironment(defaults.env, request.automationFlow) };
    managedPolicy(env);
    if (!await hasConfiguredProvider(env)) throw new AcpAuthRequiredError();
    const { bootstrap } = await import("../core/bootstrap.js");
    const { attachHarnessRpc } = await import("../rpc/harness-rpc.js");
    const { announceSessionNotices } = await import("../rpc/session-notices.js");
    const roots = [...new Set([...(defaults.fsRoots ?? []), ...(request.additionalDirectories ?? [])])];
    const harness = await bootstrap({
      clientMode: "rpc",
      cwd: request.cwd,
      env,
      ...(roots.length ? { fsRoots: roots } : {}),
      ...(request.mcpServers && Object.keys(request.mcpServers).length ? { mcpServers: request.mcpServers } : {}),
      ...(defaults.model ? { model: defaults.model } : {}),
      ...(request.sessionId ? { sessionId: request.sessionId } : {}),
      ...(request.editor ? { editor: request.editor } : {}),
    });
    if (defaults.effort) {
      const { checkEffortChoice } = await import("../providers/effort-choice.js");
      const refusal = await checkEffortChoice(harness, defaults.effort);
      if (refusal) {
        const { effortRefusalText } = await import("../tui/cli-effort.js");
        harness.dispose?.();
        throw new Error(effortRefusalText(refusal));
      }
    }
    let closed = false;
    const close = (): void => {
      if (closed) return;
      closed = true;
      void Promise.race([
        harness.host.emit("session_shutdown", { reason: "other" }),
        new Promise((resolve) => setTimeout(resolve, 2500).unref()),
      ]).catch(() => {}).finally(() => {
        try { harness.dispose?.(); } catch { }
      });
    };
    attachHarnessRpc(harness, { yolo: defaults.yolo, io, onClose: close });
    await harness.host.emit("session_start", { reason: "startup" });
    if (request.sessionId) announceSessionNotices(harness);
    return { sessionId: harness.session.id, close };
  };
}

export interface AcpListedSession {
  readonly sessionId: string;
  readonly cwd: string;
  readonly title?: string;
  readonly updatedAt?: string;
}

export function acpSessionForker(env: NodeJS.ProcessEnv): (cwd: string, sessionId: string) => Promise<string> {
  return async (cwd, sessionId) => {
    const { buildConfig } = await import("../core/config.js");
    const { forkSession } = await import("../core/session-fork.js");
    return forkSession(buildConfig({ cwd, env }).sessionDir, sessionId);
  };
}

export function acpSessionRemover(env: NodeJS.ProcessEnv): (cwd: string, sessionId: string) => Promise<void> {
  return async (cwd, sessionId) => {
    const { buildConfig } = await import("../core/config.js");
    const { archiveSession } = await import("../core/session-fork.js");
    archiveSession(buildConfig({ cwd, env }).sessionDir, sessionId);
  };
}

export function acpSessionLister(env: NodeJS.ProcessEnv): (cwd: string) => Promise<readonly AcpListedSession[]> {
  return async (cwd) => {
    const { buildConfig } = await import("../core/config.js");
    const { listSessions } = await import("../core/session.js");
    const config = buildConfig({ cwd, env });
    return listSessions(config.sessionDir)
      .filter((session) => session.messages > 0)
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .map((session) => {
        const title = session.name ?? session.preview;
        return { sessionId: session.id, cwd: config.cwd, ...(title ? { title } : {}), updatedAt: new Date(session.updatedAt).toISOString() };
      });
  };
}
