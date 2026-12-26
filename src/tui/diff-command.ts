import type { Harness } from "../core/bootstrap.js";
import { workspaceDiffs } from "../core/workspace-diff.js";
import type { TuiTheme } from "./branding.js";
import { notifyStatus } from "./command-feedback.js";
import { DiffScreen, diffText } from "./diff-screen.js";
import type { InputControl } from "./repl.js";

export async function showWorkspaceDiff(options: {
  readonly harness: Pick<Harness, "config" | "env" | "fsRoots" | "filePolicy">;
  readonly ctl: InputControl;
  readonly theme: () => TuiTheme;
  readonly signal: AbortSignal;
}): Promise<void> {
  const { harness, ctl, theme, signal } = options;
  const load = () => workspaceDiffs({ cwd: harness.config.cwd, env: harness.env, fsRoots: harness.fsRoots, filePolicy: harness.filePolicy });
  const repositories = await load();
  if (signal.aborted) return;
  if (!repositories.length) { notifyStatus(ctl, diffText(repositories)); return; }
  if (ctl.showScreen) ctl.showScreen(new DiffScreen(repositories, theme, load, () => ctl.refresh?.()));
  else ctl.write("\n" + diffText(repositories) + "\n");
}
