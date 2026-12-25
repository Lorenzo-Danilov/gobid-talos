import { mkdirSync, readdirSync, readFileSync, writeFileSync, renameSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { validateSessionId, type Session } from "../core/session.js";
import type { ActivityGroup } from "./activity-screen.js";
import { tr } from "./i18n.js";

export interface ActivityArchive { readonly id: string; readonly sessionId: string; readonly afterNodeId: string; readonly groups: readonly ActivityGroup[]; readonly at: number }
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const directory = (root: string, sessionId: string) => join(root, validateSessionId(sessionId), "activities");
export function saveActivityArchive(session: Session, groups: readonly ActivityGroup[]): ActivityArchive | undefined {
  if (!session.head || !groups.some(group => group.tasks.length)) return undefined;
  const archive: ActivityArchive = { id: randomUUID(), sessionId: session.id, afterNodeId: session.head, groups, at: Date.now() };
  const dir = directory(session.directory, session.id);
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${archive.id}.json`);
  writeFileSync(file + ".tmp", JSON.stringify(archive), { mode: 0o600, flag: "wx" });
  renameSync(file + ".tmp", file);
  return archive;
}
export function readActivityArchive(root: string, href: string): ActivityArchive {
  const match = /^talos-activities:([^/]+)\/([^/]+)$/.exec(href);
  if (!match || !uuid.test(match[2]!)) throw new Error("Invalid activity reference");
  const path = join(directory(root, match[1]!), `${match[2]}.json`);
  const archive = JSON.parse(readFileSync(path, "utf8")) as ActivityArchive;
  if (archive.id !== match[2] || archive.sessionId !== match[1] || !Array.isArray(archive.groups)) throw new Error("Invalid activity snapshot");
  return archive;
}
export function activityArchives(session: Session): readonly ActivityArchive[] {
  try {
    return readdirSync(directory(session.directory, session.id)).filter(file => uuid.test(file.replace(/\.json$/, "")))
      .slice(-1000).flatMap(file => {
        try { return [readActivityArchive(session.directory, `talos-activities:${session.id}/${file.slice(0, -5)}`)]; } catch { return []; }
      }).sort((a, b) => a.at - b.at);
  } catch { return []; }
}
export function activityArchiveLink(archive: ActivityArchive): string {
  const tasks = archive.groups.flatMap(group => group.tasks);
  const completed = tasks.filter(task => task.status === "completed").length;
  const lists = archive.groups.length > 1 ? ` · ${archive.groups.length} ${tr("liste", "lists")}` : "";
  const label = tr("Attività", "Activities") + `${lists} · ${completed}/${tasks.length}`;
  return `[${label}](talos-activities:${archive.sessionId}/${archive.id})`;
}
