import type { SessionOpener } from "./agent-daemon.js";

export function harnessOpener(baseEnv: NodeJS.ProcessEnv): SessionOpener {
  return async (request, io) => {
    const { bootstrap } = await import("../core/bootstrap.js");
    const { attachHarnessRpc } = await import("../rpc/harness-rpc.js");
    const env: NodeJS.ProcessEnv = { ...baseEnv, ...request.env };
    const harness = await bootstrap({
      clientMode: "rpc",
      cwd: request.cwd,
      env,
      ...(request.sessionId ? { sessionId: request.sessionId } : {}),
      ...(request.continueLast ? { continueLast: true } : {}),
      ...(request.model ? { model: request.model } : {}),
    });
    let closed = false;
    const close = (): void => {
      if (closed) return;
      closed = true;
      try { harness.dispose?.(); } catch { }
    };
    attachHarnessRpc(harness, { yolo: request.yolo === true, io, onClose: close });
    return { sessionId: harness.session.id, cwd: harness.config.cwd, model: harness.config.model, close };
  };
}
