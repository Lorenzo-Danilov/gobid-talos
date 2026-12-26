import type { Harness } from "../core/bootstrap.js";
import { MAIN_BRANCH, workspaceDiffs, type DiffBase } from "../core/workspace-diff.js";
import type { TuiTheme } from "./branding.js";
import { notifyStatus } from "./command-feedback.js";
import { DiffScreen, diffText } from "./diff-screen.js";
import type { InputControl } from "./repl.js";

export async function showWorkspaceDiff(options: {
  readonly harness: Pick<Harness, "config" | "env" | "fsRoots" | "filePolicy">;
  readonly ctl: InputControl;
  readonly theme: () => TuiTheme;
  readonly signal: AbortSignal;
  readonly args?: string;
}): Promise<void> {
  const { harness, ctl, theme, signal } = options, wanted = options.args?.trim();
  const base: DiffBase | undefined = !wanted ? undefined : wanted === "base" ? MAIN_BRANCH : wanted;
  const load = (from?: DiffBase) => workspaceDiffs({ cwd: harness.config.cwd, env: harness.env, fsRoots: harness.fsRoots, filePolicy: harness.filePolicy }, undefined, from);
  const repositories = await load(base);
  if (signal.aborted) return;
  if (!repositories.length) { notifyStatus(ctl, diffText(repositories)); return; }
  if (ctl.showScreen) ctl.showScreen(new DiffScreen(repositories, theme, load, () => ctl.refresh?.(), base, prompt => ctl.submitExternal?.(prompt) ?? false));
  else ctl.write("\n" + diffText(repositories) + "\n");
}
