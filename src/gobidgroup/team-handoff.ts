import { createHash, randomUUID } from "node:crypto";
import { readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { withLock, withLockSync, type FileLockOptions } from "./file-lock.js";
import { createStatCache } from "./stat-cache.js";
import type { TeamMember } from "./team-session.js";
import type { ToolResultPart } from "../core/types.js";

export interface ArtifactReference {
  readonly id: string;
  readonly scope: string;
  readonly name: string;
  readonly sha256: string;
  readonly chars: number;
}

export interface TeamHandoff {
  readonly version: 1;
  readonly id: string;
  readonly sessionId: string;
  readonly revision: number;
  readonly updatedAt: number;
  readonly members: readonly TeamMember[];
  readonly done: boolean;
  readonly failed: boolean;
  readonly report: string;
}

export function artifactReference(result: ToolResultPart): ArtifactReference | null {
  const ref = result._meta?.["talosArtifact"] as Partial<ArtifactReference> | undefined;
  return ref && /^tr\d+$/.test(ref.id ?? "") && typeof ref.scope === "string" && ref.scope.length > 0
    && /^[a-f0-9]{64}$/.test(ref.sha256 ?? "") && typeof ref.chars === "number"
    ? { id: ref.id!, scope: ref.scope, name: ref.name ?? "risultato", sha256: ref.sha256!, chars: ref.chars } : null;
}

export function saveTeamHandoff(directory: string, team: Omit<TeamHandoff, "version" | "revision" | "updatedAt">, opts?: FileLockOptions): TeamHandoff {
  return withLockSync(handoffPath(directory, team.sessionId), () => writeHandoff(directory, team), opts);
}

export function saveTeamHandoffAsync(directory: string, team: Omit<TeamHandoff, "version" | "revision" | "updatedAt">): Promise<TeamHandoff> {
  return withLock(handoffPath(directory, team.sessionId), () => writeHandoff(directory, team));
}

function writeHandoff(directory: string, team: Omit<TeamHandoff, "version" | "revision" | "updatedAt">): TeamHandoff {
  const path = handoffPath(directory, team.sessionId);
  const previous = readTeamHandoff(directory, team.sessionId);
  const result: TeamHandoff = { ...team, version: 1, revision: (previous?.revision ?? 0) + 1, updatedAt: Date.now() };
  for (const target of [handoffPath(directory, team.sessionId, team.id), path]) {
    const temp = target + "." + randomUUID() + ".tmp";
    writeFileSync(temp, JSON.stringify(result), "utf8");
    renameSync(temp, target);
  }
  return result;
}

export function isLockTimeout(error: unknown): boolean {
  return error instanceof Error && error.message.startsWith("file-lock: timeout");
}

export function readTeamHandoff(directory: string, sessionId: string, teamId?: string): TeamHandoff | null {
  try {
    const value = JSON.parse(readFileSync(handoffPath(directory, sessionId, teamId), "utf8")) as TeamHandoff;
    return validHandoff(value, sessionId, teamId) ? value : null;
  } catch { return null; }
}

function validHandoff(value: TeamHandoff | null, sessionId: string, teamId?: string): value is TeamHandoff {
  return !!value && value.version === 1 && value.sessionId === sessionId && typeof value.id === "string"
    && (!teamId || value.id === teamId) && Array.isArray(value.members) && Number.isInteger(value.revision);
}

const handoffCache = createStatCache<TeamHandoff | null>((raw) => {
  try {
    const value = JSON.parse(raw) as TeamHandoff | null;
    return value && typeof value === "object" ? Object.freeze(value) : null;
  } catch { return null; }
}, 512);

function handoffPath(directory: string, owner: string, teamId?: string): string {
  return join(directory, "team-handoffs", createHash("sha256").update(teamId ? owner + "\0" + teamId : owner).digest("hex") + ".json");
}

export function teamHandoffs(directory: string, sessionId: string): TeamHandoff[] {
  const teams = new Map<string, TeamHandoff>();
  try {
    for (const name of readdirSync(join(directory, "team-handoffs"))) {
      if (!/^[a-f0-9]{64}\.json$/.test(name)) continue;
      const value = handoffCache.read(join(directory, "team-handoffs", name));
      if (!value || value.sessionId !== sessionId || typeof value.id !== "string") continue;
      const verified = handoffCache.read(handoffPath(directory, sessionId, value.id));
      if (validHandoff(verified, sessionId, value.id)) teams.set(verified.id, verified);
    }
  } catch {}
  return [...teams.values()];
}
