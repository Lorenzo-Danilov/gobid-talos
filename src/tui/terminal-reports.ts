import type { ExtensionHost } from "../extensions/loader.js";
import { ProgramResume, resumeCommand, type ResumeLaunch } from "../core/program-resume.js";
import { ProgramStatus, programStatusWanted, type InputState } from "./program-status.js";

export const PROGRAM_STATUS_BUNDLE = "talos-program-status";

export interface TerminalReportsHarness {
  readonly host: Pick<ExtensionHost, "setBundle">;
  readonly env: NodeJS.ProcessEnv;
  readonly fsRoots: readonly string[];
  readonly config: { readonly cwd: string; readonly permMode: string };
  readonly session: { readonly id: string; readonly head?: unknown };
}

export interface TerminalReports {
  state(state: InputState): void;
  rendered(): void;
  close(): void;
}

export async function startTerminalReports(options: {
  readonly harness: TerminalReportsHarness;
  readonly answered: boolean;
  readonly token: string | undefined;
  readonly launch?: ResumeLaunch;
  readonly launchCwd: string;
  readonly userEnv: NodeJS.ProcessEnv;
  readonly write: (text: string) => void;
}): Promise<TerminalReports> {
  const { harness, write, launchCwd, userEnv, launch } = options;
  const status = programStatusWanted(harness.env, options.answered) ? new ProgramStatus(write) : undefined;
  if (status) await harness.host.setBundle(PROGRAM_STATUS_BUNDLE, api => {
    api.on("lifecycle", event => { if (event.event !== "PermissionRequest" || harness.config.permMode !== "bypassPermissions") status.lifecycle(event.event, event.data); });
    api.on("tool_call", event => { if (event.toolName === "ask_user") status.lifecycle("Question"); });
    api.on("tool_result", () => { status.lifecycle("Answered"); });
  });
  const resume = new ProgramResume({ token: options.token, write, command: () => harness.session.head ? { cwd: launchCwd,
    argv: resumeCommand({ sessionId: harness.session.id, cwd: harness.config.cwd, launchCwd, roots: harness.fsRoots, env: harness.env, userEnv, launch }) } : undefined });
  return {
    state: state => status?.input(state),
    rendered: () => resume.update(),
    close: () => { status?.close(); resume.close(); },
  };
}
