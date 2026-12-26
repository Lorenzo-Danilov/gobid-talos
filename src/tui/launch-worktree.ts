import { errorText } from "../core/values.js";
import { bootstrap, type Harness } from "../core/bootstrap.js";
import { CliArgumentError } from "../core/cli-args.js";
import { moveChat } from "./move-command.js";

export interface LaunchWorktree {
  readonly name: string;
  readonly sessionName?: string;
  readonly signal?: AbortSignal;
}

export async function openInWorktree(harness: Harness, options: LaunchWorktree): Promise<Harness> {
  const trusted = harness.projectTrusted;
  const factory: typeof bootstrap = next => bootstrap({ ...next, ...(options.sessionName ? { sessionName: options.sessionName } : {}), ...(trusted ? {} : { trustPrompt: undefined }) });
  try {
    const moved = await moveChat(options.name, { harness, signal: options.signal ?? new AbortController().signal, choose: async () => "copy",
      confirm: async action => trusted && action === "permission_rule_ask", factory });
    if (!moved) return harness;
    harness.dispose?.();
    return moved;
  } catch (error) {
    const reason = errorText(error);
    throw new CliArgumentError("--worktree: {reason}", "--worktree: {reason}", { reason });
  }
}
