import type { Harness } from "../core/bootstrap.js";
import { permitsBypass } from "../core/managed-policy.js";
import { startRpc, type RpcIo } from "./server.js";
import { createModelControl } from "./model-control.js";
import { commandSourcesFrom } from "./slash-commands.js";

export interface HarnessRpcOptions {
  readonly yolo: boolean;
  readonly io?: RpcIo;
  readonly onClose?: () => void;
}

export function attachHarnessRpc(harness: Harness, options: HarnessRpcOptions): void {
  const yolo = options.yolo && permitsBypass(harness.env);
  startRpc(harness.deps(async () => yolo), {
    autoApprove: yolo,
    models: createModelControl(harness),
    commands: commandSourcesFrom(harness),
    extensionHost: harness.host,
    ...(options.io ? { io: options.io } : {}),
    ...(options.onClose ? { onClose: options.onClose } : {}),
    permModes: {
      get: () => harness.config.permMode,
      set: (permMode) => { harness.config = { ...harness.config, permMode }; },
      bypassLevel: () => harness.config.bypassLevel,
      review: async (action, detail, signal, goal) => {
        const resolved = harness.providers.resolve(harness.config.model);
        if (!resolved) return null;
        const { reviewPermission } = await import("../core/permission-review.js");
        return reviewPermission({ provider: resolved.provider, model: resolved.modelId, cwd: harness.config.cwd, action, detail,
          history: harness.session.history(), goal, signal, env: harness.env });
      },
    },
  });
}
