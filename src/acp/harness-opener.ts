import type { AcpTalosOpener } from "./session.js";

export interface AcpHarnessDefaults {
  readonly env: NodeJS.ProcessEnv;
  readonly yolo: boolean;
  readonly model?: string;
  readonly fsRoots?: readonly string[];
}

export function acpHarnessOpener(defaults: AcpHarnessDefaults): AcpTalosOpener {
  return async (request, io) => {
    const { bootstrap } = await import("../core/bootstrap.js");
    const { attachHarnessRpc } = await import("../rpc/harness-rpc.js");
    const harness = await bootstrap({
      clientMode: "rpc",
      cwd: request.cwd,
      env: { ...defaults.env },
      ...(defaults.fsRoots?.length ? { fsRoots: [...defaults.fsRoots] } : {}),
      ...(defaults.model ? { model: defaults.model } : {}),
      ...(request.sessionId ? { sessionId: request.sessionId } : {}),
    });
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
    return { sessionId: harness.session.id, close };
  };
}
