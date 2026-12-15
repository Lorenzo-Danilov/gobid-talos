import { tr } from "./i18n.js";
import { STARTUP_TITLE, TITLE_RESTORE, TITLE_SAVE, terminalTitleAllowed } from "./instant-frame.js";

export interface TitlePlanTask { readonly title: string; readonly status: string }

export interface TitleContext {
  readonly name?: string;
  readonly tasks?: readonly TitlePlanTask[];
}

export interface TitleState extends TitleContext {
  readonly busy: boolean;
  readonly waiting?: boolean;
}

const MAX_PART = 48;

function titlePart(text: string): string {
  const single = text.replace(/[\x00-\x1f\x7f-\x9f]+/g, " ").replace(/\s+/g, " ").trim();
  return single.length > MAX_PART ? single.slice(0, MAX_PART - 1) + "…" : single;
}

export function planProgress(tasks: readonly TitlePlanTask[] | undefined): { position: number; total: number; current: string | null } | null {
  if (!tasks?.length) return null;
  const open = tasks.some(task => task.status === "pending" || task.status === "running");
  if (!open) return null;
  const done = tasks.filter(task => task.status === "completed").length;
  const running = tasks.find(task => task.status === "running");
  return { position: Math.min(tasks.length, done + (running ? 1 : 0)), total: tasks.length, current: running ? titlePart(running.title) : null };
}

export function terminalTitleText(state: TitleState): string {
  const name = state.name ? titlePart(state.name) : "";
  if (!state.busy && !state.waiting) return name || STARTUP_TITLE;
  const plan = planProgress(state.tasks);
  const label = state.waiting ? `? ${tr("In attesa di risposta", "Waiting for your answer")}` : tr("Elaborazione", "Working");
  return [label, plan ? `${plan.position}/${plan.total}` : "", name].filter(Boolean).join(" · ");
}

export function terminalTitleEnabled(env: NodeJS.ProcessEnv, tty: boolean): boolean {
  return tty && terminalTitleAllowed(env);
}

export class TerminalTitle {
  private last: string | null;
  private pushed: boolean;
  constructor(private readonly write: (text: string) => void, private readonly enabled: boolean, alreadySaved = false) {
    this.pushed = enabled && alreadySaved;
    this.last = this.pushed ? STARTUP_TITLE : null;
  }

  update(state: TitleState): void {
    if (!this.enabled) return;
    const text = terminalTitleText(state);
    if (text === this.last) return;
    const push = this.pushed ? "" : TITLE_SAVE;
    this.pushed = true;
    this.last = text;
    this.write(`${push}\x1b]0;${text}\x07`);
  }

  restore(): void {
    if (!this.enabled || !this.pushed) return;
    this.pushed = false;
    this.last = null;
    this.write(TITLE_RESTORE);
  }
}
