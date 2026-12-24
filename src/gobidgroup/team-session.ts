import { setTimeout as delay } from "node:timers/promises";
import { isLockTimeout, saveTeamHandoff, saveTeamHandoffAsync, type ArtifactReference } from "./team-handoff.js";

export const AGENT_ASSIGNMENT=Symbol("talos.agent.resume-assignment");

export interface TeamMember {
  readonly [AGENT_ASSIGNMENT]?:import("../core/types.js").SpawnAgentSpec;
  readonly parentId?:string;
  readonly slug: string;
  readonly spawnedBy?:string;
  readonly description?:string;
  readonly role: string;
  readonly mandate: string;
  readonly status?: "queued" | "running" | "completed" | "failed";
  readonly summary?: string;
  readonly error?: string;
  readonly after?: readonly string[];
  readonly area?: readonly string[];
  readonly castle?: string;
  readonly tasks?: readonly string[];
  readonly artifacts?: readonly ArtifactReference[];
}

export interface LiveTeam {
  readonly revision?: number;
  readonly persistenceError?: string;
  readonly id: string;
  readonly sessionId: string;
  readonly members: readonly TeamMember[];
  readonly startedAt: number;
  readonly work: Promise<string>;
  readonly done: boolean;
  readonly report: string;
  readonly failed: boolean;
}

interface MutableTeam {
  sessionDir?: string;
  revision: number;
  persistenceError?: string;
  id: string;
  sessionId: string;
  members: readonly TeamMember[];
  startedAt: number;
  work: Promise<string>;
  done: boolean;
  report: string;
  failed: boolean;
  runs?: number;
  saving?: boolean;
  dirty?: boolean;
}

const teams = new Map<string, MutableTeam>();
const teamListeners = new Set<(team: LiveTeam) => void>();

export const teamChanges = {
  subscribe(listener: (team: LiveTeam) => void): () => void {
    teamListeners.add(listener);
    return () => { teamListeners.delete(listener); };
  },
};

function announce(team: MutableTeam): void {
  for (const listener of [...teamListeners]) {
    try { listener(snapshot(team)); } catch { }
  }
}

function teamKey(sessionId: string, teamId: string): string {
  return `${sessionId}\u0000${teamId}`;
}

function snapshot(team: MutableTeam): LiveTeam {
  return {
    revision: team.revision,
    ...(team.persistenceError ? { persistenceError: team.persistenceError } : {}),
    id: team.id,
    sessionId: team.sessionId,
    members: team.members,
    startedAt: team.startedAt,
    work: team.work,
    done: team.done,
    report: team.report,
    failed: team.failed,
  };
}

export function registerTeam(input: {
  readonly sessionDir?: string;
  readonly id: string;
  readonly sessionId: string;
  readonly members: readonly TeamMember[];
  readonly work: Promise<string>;
  readonly at: number;
  readonly merge?: boolean;
}): LiveTeam {
  const existing = input.merge ? teams.get(teamKey(input.sessionId, input.id)) : undefined;
  const own = new Set(input.members.map((member) => member.slug));
  const team: MutableTeam = existing ?? {
    sessionDir: input.sessionDir,
    revision: 0,
    id: input.id,
    sessionId: input.sessionId,
    members: [],
    startedAt: input.at,
    work: Promise.resolve(""),
    done: false,
    report: "",
    failed: false,
    runs: 0,
  };
  team.members = [...team.members.filter((member) => !own.has(member.slug)),
    ...input.members.map((member) => ({ ...member, status: existing ? "queued" as const : member.status ?? "queued" }))];
  team.runs = (team.runs ?? 0) + 1;
  team.done = false;
  const previous = existing ? team.work : undefined;
  team.work = previous ? Promise.allSettled([previous, input.work]).then(() => team.report) : input.work;
  teams.set(teamKey(input.sessionId, input.id), team);
  checkpoint(team);
  const settle = (patch: (member: TeamMember) => TeamMember, report: string): void => {
    team.members = team.members.map((member) => own.has(member.slug) ? patch(member) : member);
    team.runs = Math.max(0, (team.runs ?? 1) - 1);
    team.done = team.runs === 0;
    team.report = report;
    team.failed = team.members.some((member) => member.status === "failed");
    checkpoint(team);
  };
  void input.work.then(
    (report) => settle((member) => ({ ...member, status: member.status === "failed" ? "failed" : "completed" }), String(report ?? "")),
    (error: unknown) => {
      const message = error instanceof Error ? error.message : String(error);
      settle((member) => member.status === "completed" ? member : { ...member, status: "failed", error: message }, message);
    },
  );
  return snapshot(team);
}

export function teamForSession(sessionId: string): LiveTeam | null {
  let ultima: MutableTeam | null = null;
  for (const team of teams.values()) {
    if (team.sessionId !== sessionId) continue;
    if (!ultima || team.startedAt >= ultima.startedAt) ultima = team;
  }
  return ultima ? snapshot(ultima) : null;
}

export function teamsForSession(sessionId:string):readonly LiveTeam[]{return [...teams.values()].filter(team=>team.sessionId===sessionId).map(snapshot);}

export function teamById(sessionId: string, teamId: string): LiveTeam | null {
  const team = teams.get(teamKey(sessionId, teamId));
  return team ? snapshot(team) : null;
}

export function pendingMembers(team: LiveTeam): readonly string[] {
  return team.done ? [] : team.members.filter((member) => member.status !== "completed" && member.status !== "failed").map((m) => m.slug);
}

export function teamByKingdom(teamId: string): LiveTeam | null {
  for (const team of teams.values()) if (team.id === teamId) return snapshot(team);
  return null;
}

export function updateTeamMember(teamId: string, slug: string, patch: Pick<TeamMember, "status" | "summary" | "error" | "artifacts">): void {
  for (const team of teams.values()) {
    if (team.id !== teamId) continue;
    team.members = team.members.map((member) => member.slug === slug ? { ...member, ...patch } : member);
    team.failed = team.members.some((member) => member.status === "failed");
    checkpoint(team);
  }
}

const handoffOf = (team: MutableTeam) => ({ id: team.id, sessionId: team.sessionId,
  members: team.members, done: team.done, failed: team.failed, report: team.report });

function checkpoint(team: MutableTeam): void {
  announce(team);
  if (!team.sessionDir) { team.revision++; return; }
  if (team.saving) { team.dirty = true; return; }
  try {
    const saved = saveTeamHandoff(team.sessionDir, handoffOf(team), { timeoutMs: 0 });
    team.revision = saved.revision;
    delete team.persistenceError;
  } catch (error) {
    if (!isLockTimeout(error)) { team.persistenceError = error instanceof Error ? error.message : String(error); return; }
    const directory = team.sessionDir;
    team.saving = true;
    void (async () => {
      do {
        team.dirty = false;
        try {
          const saved = await saveTeamHandoffAsync(directory, handoffOf(team));
          team.revision = saved.revision;
          delete team.persistenceError;
        } catch (failure) { team.persistenceError = failure instanceof Error ? failure.message : String(failure); }
      } while (team.dirty);
    })().finally(() => { team.saving = false; });
  }
}

export async function waitForTeamChange(team: LiveTeam, signal: AbortSignal, interrupted: () => boolean): Promise<void> {
  const signature = (current: LiveTeam): string => JSON.stringify(current.members.map((member) => [member.slug, member.status]));
  const before = signature(team);
  while (!signal.aborted && !interrupted()) {
    const current = teamById(team.sessionId, team.id);
    if (!current || current.done || signature(current) !== before) return;
    try { await delay(100, undefined, { signal }); } catch { return; }
  }
}

export function forgetTeam(sessionId: string, teamId: string): void {
  teams.delete(teamKey(sessionId, teamId));
}

export function __resetTeams(): void {
  teams.clear();
}
