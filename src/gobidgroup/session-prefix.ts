import { lstatSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { formatUserProfile, readUserProfile } from "./user-profile.js";
import { untrustedPromptText } from "../core/host-markers.js";
import { externalMemoryNote, memoryBlock } from "../core/memory-prompt.js";
import { clipLine, readMemoryIndex, reconcileIndex } from "../core/project-memory.js";
import { ensureSessionDataDir, sessionDataDir } from "../core/session-log.js";
import { isRecord } from "../core/values.js";

const PREFIX_FILE = "stable-prefix.json";
const MAX_UPDATE_LINES = 60;
const INDEX_REF = /\]\(([^)]+\.md)\)/;

interface FrozenPrefix {
  readonly version: 1;
  readonly memoryDir: string;
  readonly index: string;
  readonly external: string;
  readonly profile: string;
  readonly facts: readonly string[];
  readonly memoryAnnounced: boolean;
  readonly profileAnnounced: boolean;
}

export interface PrefixUpdate {
  readonly key: "memory-update" | "profile-update";
  readonly label: string;
  readonly text: string;
}

export interface SessionPrefix {
  readonly memory: string;
  readonly profile: string;
  readonly updates: readonly PrefixUpdate[];
}

export interface PrefixSources {
  readonly memoryDir: string;
  readonly sessionDir: string;
  readonly cwd: string;
  readonly env: NodeJS.ProcessEnv;
  readonly restart: boolean;
}

const bySession = new WeakMap<object, FrozenPrefix>();

const indexLines = (index: string): readonly string[] => index.split("\n").map((line) => line.trim()).filter((line) => INDEX_REF.test(line));
const indexFile = (line: string): string => INDEX_REF.exec(line)?.[1] ?? "";

function limited(lines: readonly string[], hint: string): readonly string[] {
  return lines.length <= MAX_UPDATE_LINES ? lines
    : [`${lines.length - MAX_UPDATE_LINES} novita' precedenti non mostrate: ${hint}`, ...lines.slice(-MAX_UPDATE_LINES)];
}

export function memoryIndexUpdate(frozen: string, current: string): string {
  const before = indexLines(frozen), after = indexLines(current);
  const known = new Set(before), present = new Set(after.map(indexFile));
  const changes = [
    ...after.filter((line) => !known.has(line)).map((line) => `aggiunta o aggiornata: ${untrustedPromptText(clipLine(line))}`),
    ...before.filter((line) => !present.has(indexFile(line))).map((line) => `cancellata: ${untrustedPromptText(indexFile(line))}`),
  ];
  return changes.length ? [
    "[TALOS_MEMORY_UPDATE]",
    "L'indice MEMORY.md e' cambiato dopo l'inizio della sessione. Queste righe prevalgono su quelle nelle istruzioni:",
    ...limited(changes, "memory_read con query"),
  ].join("\n") : "";
}

export function profileUpdate(known: readonly string[], current: readonly string[]): string {
  const before = new Set(known), now = new Set(current);
  const changes = [
    ...current.filter((fact) => !before.has(fact)).map((fact) => `nuovo o corretto: ${untrustedPromptText(fact)}`),
    ...known.filter((fact) => !now.has(fact)).map((fact) => `non piu' valido: ${untrustedPromptText(fact)}`),
  ];
  return changes.length ? [
    "[TALOS_PROFILE_UPDATE]",
    "Il profilo della persona e' cambiato dopo l'inizio della sessione:",
    ...limited(changes, "user_profile"),
  ].join("\n") : "";
}

const MEMORY_UNCHANGED = "[TALOS_MEMORY_UPDATE]\nL'indice MEMORY.md e' di nuovo quello di inizio sessione: ignora le variazioni precedenti.";
const PROFILE_UNCHANGED = "[TALOS_PROFILE_UPDATE]\nIl profilo della persona e' di nuovo quello di inizio sessione: ignora le variazioni precedenti.";

function location(session: object): { readonly directory: string; readonly id: string } | undefined {
  const { directory, id } = session as { readonly directory?: unknown; readonly id?: unknown };
  return typeof directory === "string" && typeof id === "string" ? { directory, id } : undefined;
}

function isFrozen(value: unknown): value is FrozenPrefix {
  return isRecord(value) && value["version"] === 1
    && ["memoryDir", "index", "external", "profile"].every((key) => typeof value[key] === "string")
    && Array.isArray(value["facts"]) && value["facts"].every((fact) => typeof fact === "string")
    && typeof value["memoryAnnounced"] === "boolean" && typeof value["profileAnnounced"] === "boolean";
}

function restore(session: object): FrozenPrefix | undefined {
  const at = location(session);
  if (!at) return undefined;
  try {
    const file = join(sessionDataDir(at.directory, at.id), PREFIX_FILE);
    if (!lstatSync(file).isFile()) return undefined;
    const parsed: unknown = JSON.parse(readFileSync(file, "utf8"));
    return isFrozen(parsed) ? parsed : undefined;
  } catch {
    return undefined;
  }
}

function remember(session: object, frozen: FrozenPrefix): void {
  bySession.set(session, frozen);
  const at = location(session);
  if (!at) return;
  try {
    const file = join(ensureSessionDataDir(at.directory, at.id), PREFIX_FILE);
    const temporary = `${file}.${randomUUID()}.tmp`;
    writeFileSync(temporary, JSON.stringify(frozen), { encoding: "utf8", mode: 0o600, flag: "wx" });
    renameSync(temporary, file);
  } catch {
  }
}

export function sessionPrefix(session: object, sources: PrefixSources): SessionPrefix {
  const { memoryDir, sessionDir } = sources;
  const index = memoryDir ? reconcileIndex(memoryDir, readMemoryIndex(memoryDir)).trim() : "";
  const profile = readUserProfile(sessionDir);
  const facts = profile.facts.map((fact) => fact.text);
  const stored = sources.restart ? undefined : bySession.get(session) ?? restore(session);
  const usable = stored?.memoryDir === memoryDir ? stored : undefined;
  const base: FrozenPrefix = usable ?? {
    version: 1, memoryDir, index, external: externalMemoryNote(memoryDir ? sources.cwd : "", sources.env),
    profile: formatUserProfile(profile), facts, memoryAnnounced: false, profileAnnounced: false,
  };
  const memoryText = memoryIndexUpdate(base.index, index) || (base.memoryAnnounced ? MEMORY_UNCHANGED : "");
  const profileText = profileUpdate(base.facts, facts) || (base.profileAnnounced ? PROFILE_UNCHANGED : "");
  const next: FrozenPrefix = { ...base, memoryAnnounced: Boolean(memoryText), profileAnnounced: Boolean(profileText) };
  if (!usable || next.memoryAnnounced !== base.memoryAnnounced || next.profileAnnounced !== base.profileAnnounced) remember(session, next);
  else bySession.set(session, base);
  return {
    memory: memoryDir ? memoryBlock(base.index, base.external) : "",
    profile: base.profile,
    updates: [
      ...(memoryText ? [{ key: "memory-update" as const, label: "Novita' della memoria", text: memoryText }] : []),
      ...(profileText ? [{ key: "profile-update" as const, label: "Novita' del profilo", text: profileText }] : []),
    ],
  };
}
