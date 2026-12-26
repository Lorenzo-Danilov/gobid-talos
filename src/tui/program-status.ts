import { envSwitch } from "../core/saved-switch.js";

export const PROGRAM_STATUS_QUERY = "\x1b]7501;?\x1b\\";
export const PROGRAM_STATUS_REPLY = /\x1b\]7501;\?[^\x07\x1b]*(?:\x07|\x1b\\)/;

export type ProgramState = "idle" | "working" | "blocked" | "done" | "error";
export type BlockedKind = "permission" | "question";
export interface ProgramReport { readonly state: ProgramState; readonly kind?: BlockedKind }

export function programStatusSequence(report: ProgramReport | "clear"): string {
  if (report === "clear") return "\x1b]7501;state=clear\x1b\\";
  return "\x1b]7501;state=" + report.state + (report.state === "blocked" && report.kind ? ":kind=" + report.kind : "") + ":app=talos\x1b\\";
}

export function programStatusWanted(env: NodeJS.ProcessEnv, answered: boolean): boolean {
  return envSwitch(env["TALOS_PROGRAM_STATUS"]) ?? answered;
}

export interface InputState { readonly status: string; readonly waitingFor?: string }

export class ProgramStatus {
  private request?: BlockedKind;
  private outcome: ProgramState = "idle";
  private settled: ProgramState = "idle";
  private working = false;
  private last = "";
  private waiting?: InputState;

  constructor(private readonly write: (text: string) => void) { this.report({ state: "idle" }); }

  lifecycle(event: string, data: Readonly<Record<string, unknown>> = {}): void {
    if (data["teammate_name"]) return;
    if (event === "PermissionRequest") this.request = "permission";
    else if (event === "Question") this.request = "question";
    else if (event === "Answered") this.request = undefined;
    else if (event === "Stop") this.outcome = "done";
    else if (event === "StopFailure") this.outcome = data["interrupted"] ? "idle" : "error";
    if (this.request && this.waiting) this.input(this.waiting);
  }

  input(state: InputState): void {
    this.waiting = state.status === "waiting" ? state : undefined;
    if (state.status === "waiting") {
      const kind = state.waitingFor === "input needed" ? "question" : this.request;
      if (kind) this.report({ state: "blocked", kind });
      else this.report({ state: this.working ? "working" : this.settled });
      return;
    }
    if (state.status === "busy") {
      if (!this.working) this.outcome = "idle";
      else this.request = undefined;
      this.working = true;
      this.report({ state: "working" });
      return;
    }
    if (this.working) this.settled = this.outcome;
    this.working = false;
    this.request = undefined;
    this.report({ state: this.settled });
  }

  close(): void { this.write(programStatusSequence("clear")); }

  private report(report: ProgramReport): void {
    const sequence = programStatusSequence(report);
    if (sequence === this.last) return;
    this.last = sequence;
    this.write(sequence);
  }
}
