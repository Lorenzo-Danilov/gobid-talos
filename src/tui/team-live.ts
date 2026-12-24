import type { LiveTeam, TeamMember } from "../gobidgroup/team-session.js";
import { joinDotted } from "../core/text.js";
import { agentName } from "./agent-label.js";
import { tr } from "./i18n.js";
import { fitLine, oneLine, plainText } from "./terminal-text.js";
import { elapsedText, type WorkflowLiveStyle, type WorkflowLiveTarget } from "./workflow-live.js";

const MAX_MEMBERS = 10;

export interface TeamTimes {
  readonly startedAt?: number;
  readonly endedAt?: number;
}

export interface TeamView {
  readonly members: readonly TeamMember[];
  readonly times: ReadonlyMap<string, TeamTimes>;
  readonly startedAt: number;
  readonly endedAt?: number;
  readonly activity?: (slug: string) => string | undefined;
}

const settled = (member: TeamMember): boolean => member.status === "completed" || member.status === "failed";

const shownTime = (ms: number): string => ms >= 1000 ? elapsedText(ms) : "";

function memberTime(times: TeamTimes | undefined, now: number): string {
  return times?.startedAt === undefined ? "" : shownTime((times.endedAt ?? now) - times.startedAt);
}

function memberRow(member: TeamMember, view: TeamView, now: number, style: WorkflowLiveStyle, named: boolean): string {
  const name = named ? agentName(member.slug) : "", time = memberTime(view.times.get(member.slug), now);
  const label = (mark: string, text: string, detail: string): string => [mark, text, detail && style.dim(detail)].filter(Boolean).join(" ");
  switch (member.status) {
    case "completed": return label(style.green("✓"), style.dim(name), joinDotted([tr("ha finito", "finished"), time]));
    case "failed": return label(style.red("✗"), name, joinDotted([tr("non riuscito", "failed"), oneLine(plainText(member.error ?? "")), time]));
    case "running": return label(style.accent("•"), name, joinDotted([oneLine(plainText(view.activity?.(member.slug) ?? "")) || tr("al lavoro", "working"), time]));
    default: {
      const waiting = (member.after ?? []).filter(slug => view.members.some(other => other.slug === slug && !settled(other)));
      return label(style.dim("○"), style.dim(name), waiting.length ? tr("aspetta {names}", "waiting for {names}", { names: waiting.map(agentName).join(", ") }) : tr("in attesa", "waiting"));
    }
  }
}

function outcomeRow(view: TeamView, now: number, style: WorkflowLiveStyle): string {
  const failed = view.members.filter(member => member.status === "failed"), total = view.members.length;
  const elapsed = shownTime((view.endedAt ?? now) - view.startedAt);
  const count = total > 1 ? tr("{done}/{total} collaboratori", "{done}/{total} agents", { done: total - failed.length, total }) : "";
  if (!failed.length) return style.green("✓") + " " + style.dim(joinDotted([tr("Completato", "Completed"), count, elapsed]));
  const reason = failed.length === 1 ? oneLine(plainText(failed[0]!.error ?? "")) : "";
  return style.red("✗ " + tr("Non riuscito", "Failed")) + (total > 1 ? " · " + failed.map(member => agentName(member.slug)).join(", ") : "") + style.dim(["", ...[reason, count, elapsed].filter(Boolean)].join(" · "));
}

export function teamLiveRows(view: TeamView, now: number, width: number, style: WorkflowLiveStyle): string[] {
  const fit = (rows: readonly string[]): string[] => rows.map(row => fitLine(row, Math.max(8, width - 1)));
  const { members } = view;
  if (members.every(settled)) return fit(["   └ " + outcomeRow(view, now, style)]);
  if (members.length === 1) return fit(["   └ " + memberRow(members[0]!, view, now, style, false)]);
  const done = members.filter(settled).length, active = members.filter(member => member.status === "running").length;
  const shown = members.length <= MAX_MEMBERS ? members : [...members].sort((a, b) => Number(settled(a)) - Number(settled(b))).slice(0, MAX_MEMBERS);
  const hidden = members.length - shown.length;
  return fit([
    "   └ " + style.dim(joinDotted([tr("{done}/{total} conclusi", "{done}/{total} finished", { done, total: members.length }), active ? tr("{count} al lavoro", "{count} working", { count: active }) : "", shownTime(now - view.startedAt)])),
    ...shown.map(member => "     " + memberRow(member, view, now, style, true)),
    ...(hidden ? ["     " + style.dim(tr("… altri {count}", "… {count} more", { count: hidden }))] : []),
  ]);
}

export interface TeamLiveSource {
  subscribe(listener: (team: LiveTeam) => void): () => void;
}

export class TeamLiveCard {
  private view: TeamView | undefined;
  private team = "";
  private slugs: ReadonlySet<string> = new Set();
  private timer: ReturnType<typeof setInterval> | undefined;
  private readonly release: () => void;
  private finished = false;
  private returned = false;

  constructor(private readonly options: {
    readonly key: string;
    readonly index: number;
    readonly owns: (member: TeamMember) => boolean;
    readonly target: WorkflowLiveTarget;
    readonly source: TeamLiveSource;
    readonly style: WorkflowLiveStyle;
    readonly activity?: (slug: string) => string | undefined;
    readonly now?: () => number;
    readonly tickMs?: number;
  }) {
    this.release = options.source.subscribe(team => this.observe(team));
  }

  private now(): number { return (this.options.now ?? Date.now)(); }

  private observe(team: LiveTeam): void {
    if (this.finished || this.team && this.team !== team.id) return;
    const members = team.members.filter(member => this.view ? this.slugs.has(member.slug) : !settled(member) && this.options.owns(member));
    if (!members.length) return;
    const now = this.now();
    if (!this.view) { this.team = team.id; this.slugs = new Set(members.map(member => member.slug)); }
    const times = new Map(members.map(member => {
      const known = this.view?.times.get(member.slug), startedAt = known?.startedAt ?? (member.status === "running" || settled(member) ? now : undefined);
      return [member.slug, { ...(startedAt === undefined ? {} : { startedAt }), ...(settled(member) ? { endedAt: known?.endedAt ?? now } : {}) }] as const;
    }));
    const over = members.every(settled);
    this.view = { members, times, startedAt: this.view?.startedAt ?? now, ...(over ? { endedAt: now } : {}), ...(this.options.activity ? { activity: this.options.activity } : {}) };
    this.paint();
    if (over) { if (this.returned) this.detach(); return; }
    if (!this.timer && this.options.tickMs !== 0) {
      this.timer = setInterval(() => this.paint(), this.options.tickMs ?? 1000);
      this.timer.unref?.();
    }
  }

  private paint(): void {
    const view = this.view;
    if (this.finished || !view) return;
    this.options.target.setLiveRows?.(this.options.key, this.options.index, columns => teamLiveRows(view, this.now(), columns, this.options.style));
  }

  private detach(): void {
    this.finished = true;
    if (this.timer) { clearInterval(this.timer); this.timer = undefined; }
    this.release();
  }

  get following(): boolean { return this.returned; }

  result(failed: boolean): void {
    if (this.finished) return;
    if (failed || !this.view) { this.stop(); return; }
    this.returned = true;
    if (this.view.endedAt !== undefined) this.detach();
  }

  stop(): void {
    if (this.finished) return;
    this.detach();
    this.options.target.clearLiveRows?.(this.options.key);
  }
}
