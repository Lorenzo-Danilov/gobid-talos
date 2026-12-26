import { throughTmux } from "../notifications/terminal.js";
import { planProgress, type TitleState } from "./terminal-title.js";
import { tabProgressChoice } from "./ui-preferences.js";

const REFRESH_MS = 5000;

function atLeast(version: string | undefined, wanted: readonly number[]): boolean {
  const parts = (version ?? "").split(/[.-]/).map(Number);
  for (const [index, value] of wanted.entries()) {
    const part = parts[index] ?? 0;
    if (!Number.isFinite(part) || part < value) return false;
    if (part > value) return true;
  }
  return true;
}

export function showsTabProgress(env: NodeJS.ProcessEnv): boolean {
  if (env["TMUX"] || env["STY"] || env["TERM"] === "dumb") return false;
  const program = (env["TERM_PROGRAM"] ?? "").toLowerCase(), version = env["TERM_PROGRAM_VERSION"];
  if (env["WT_SESSION"] || env["ConEmuANSI"] === "ON" || env["GHOSTTY_RESOURCES_DIR"] || env["TERM"] === "xterm-ghostty") return true;
  if (program === "ghostty" || program === "mintty") return true;
  if (program === "wezterm") return atLeast(version, [20250209]);
  if (program === "iterm.app") return atLeast(version, [3, 6, 6]);
  return program === "vscode" && atLeast(version, [1, 97]);
}

export function tabProgressState(state: TitleState): string {
  if (!state.busy && !state.waiting) return "0;0";
  const plan = planProgress(state.tasks), done = plan ? Math.min(100, Math.round((state.tasks ?? []).filter(task => task.status === "completed").length / plan.total * 100)) : 0;
  if (state.waiting) return "4;" + (done || 100);
  return done ? "1;" + done : "3;0";
}

export class TabProgress {
  private last = "0;0";
  private at = 0;
  constructor(private readonly write: (text: string) => void, private readonly env: NodeJS.ProcessEnv, private readonly tty: boolean, private readonly now: () => number = Date.now) {}

  update(state: TitleState): void {
    const choice = tabProgressChoice();
    this.send(this.tty && (choice === "on" || choice === "auto" && showsTabProgress(this.env)) ? tabProgressState(state) : "0;0");
  }

  clear(): void { this.send("0;0"); }

  private send(state: string): void {
    if (state === this.last && (state === "0;0" || this.now() - this.at < REFRESH_MS)) return;
    this.last = state; this.at = this.now();
    const sequence = "\x1b]9;4;" + state + "\x1b\\";
    this.write(this.env["TMUX"] ? throughTmux(sequence) : sequence);
  }
}
