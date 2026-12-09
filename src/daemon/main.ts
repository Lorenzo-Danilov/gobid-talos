import { DaemonRunningError, startAgentDaemon, type AgentDaemon } from "./agent-daemon.js";
import { harnessOpener } from "./harness-opener.js";
import { agentSocketPath, preparePrivateDirectory } from "./paths.js";

const DEFAULT_IDLE_MS = 15 * 60_000;

export async function runAgentDaemonMain(env: NodeJS.ProcessEnv, version: string): Promise<void> {
  const socketPath = agentSocketPath(env, version);
  preparePrivateDirectory(socketPath);
  let daemon: AgentDaemon | undefined;
  const shutdown = (): void => { void (daemon?.close() ?? Promise.resolve()).then(() => process.exit(0)); };
  try {
    daemon = await startAgentDaemon({
      socketPath,
      version,
      open: harnessOpener(env),
      idleMs: Number(env["TALOS_DAEMON_IDLE_MS"]) || DEFAULT_IDLE_MS,
      onIdle: shutdown,
    });
  } catch (error) {
    if (error instanceof DaemonRunningError) return;
    throw error;
  }
  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);
  process.on("SIGHUP", () => {});
}
