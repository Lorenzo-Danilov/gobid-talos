import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { effectiveToolName } from "../core/effort.js";
import type { Message } from "../core/types.js";

const PROFILE_FILE = "user-profile.json";
const PROFILE_VERSION = 1;
const MAX_FACTS = 48;
const MAX_FACT_CHARS = 300;
const MAX_INJECTED = 14;

export interface UserFact {
  readonly id: string;
  readonly text: string;
  readonly kind: string;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly hits: number;
}

export interface UserProfile {
  readonly version: number;
  readonly facts: readonly UserFact[];
}

const EMPTY: UserProfile = { version: PROFILE_VERSION, facts: [] };

function normalize(text: string): string {
  return String(text || "")
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function profilePath(sessionDir: string): string {
  return join(sessionDir, PROFILE_FILE);
}

export function readUserProfile(sessionDir: string): UserProfile {
  if (!sessionDir) return EMPTY;
  const file = profilePath(sessionDir);
  if (!existsSync(file)) return EMPTY;
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8")) as UserProfile;
    if (!parsed || parsed.version !== PROFILE_VERSION || !Array.isArray(parsed.facts)) return EMPTY;
    return parsed;
  } catch {
    return EMPTY;
  }
}

function save(sessionDir: string, profile: UserProfile): boolean {
  try {
    const file = profilePath(sessionDir);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify(profile), "utf8");
    return true;
  } catch {
    return false;
  }
}

export function rememberUserFact(
  sessionDir: string,
  text: string,
  kind = "preference",
  now = Date.now(),
): { readonly ok: boolean; readonly reinforced: boolean; readonly profile: UserProfile } {
  const clean = String(text || "").replace(/\s+/g, " ").trim().slice(0, MAX_FACT_CHARS);
  if (!clean) return { ok: false, reinforced: false, profile: readUserProfile(sessionDir) };
  const current = readUserProfile(sessionDir);
  const key = normalize(clean);
  const existing = current.facts.find((fact) => normalize(fact.text) === key);
  const facts = existing
    ? current.facts.map((fact) => (fact === existing
      ? { ...fact, text: clean, kind: kind || fact.kind, updatedAt: now, hits: fact.hits + 1 }
      : fact))
    : [
      ...current.facts,
      { id: `u${now.toString(36)}`, text: clean, kind: kind || "preference", createdAt: now, updatedAt: now, hits: 1 },
    ];
  const pruned = facts.length <= MAX_FACTS
    ? facts
    : [...facts].sort((a, b) => b.hits - a.hits || b.updatedAt - a.updatedAt).slice(0, MAX_FACTS);
  const profile: UserProfile = { version: PROFILE_VERSION, facts: pruned };
  return { ok: save(sessionDir, profile), reinforced: !!existing, profile };
}

export function forgetUserFact(sessionDir: string, needle: string): { readonly ok: boolean; readonly removed: number } {
  const key = normalize(needle);
  if (!key) return { ok: false, removed: 0 };
  const current = readUserProfile(sessionDir);
  const facts = current.facts.filter((fact) => !normalize(fact.text).includes(key) && fact.id !== needle);
  const removed = current.facts.length - facts.length;
  if (!removed) return { ok: true, removed: 0 };
  return { ok: save(sessionDir, { version: PROFILE_VERSION, facts }), removed };
}

export function formatUserProfile(profile: UserProfile, max = MAX_INJECTED): string {
  const facts = [...profile.facts]
    .sort((a, b) => b.hits - a.hits || b.updatedAt - a.updatedAt)
    .slice(0, Math.max(1, max));
  if (!facts.length) return "";
  const lines = facts.map((fact) => `- ${fact.text}`);
  return [
    "Chi hai davanti (fatti durevoli, non riscoprirli e non richiederli):",
    ...lines,
  ].join("\n");
}

const SAVE_TOOLS = /^(?:memory_save|user_profile|remember|gobidgroup_note)$/;
const EDIT_TOOLS = /^(?:edit_file|write_file)$/;

export function persistenceActivity(history: readonly Message[]): {
  readonly memoryWrites: number; readonly editedFiles: number; readonly turns: number;
} {
  let memoryWrites = 0, turns = 0;
  const edited = new Set<string>();
  for (const message of history) {
    if (message.notice) continue;
    if (message.role === "user") {
      const typed = !message.isMeta && message.origin?.kind !== "system"
        && !message.content.some((part) => part.type === "tool_result")
        && message.content.some((part) => part.type === "text" && part.text.trim());
      if (typed) turns += 1;
      continue;
    }
    for (const part of message.content) {
      if (part.type !== "tool_call") continue;
      const code = part.input["mode"] === "program" || part.name === "run_program" ? String(part.input["code"] ?? "") : "";
      if (code) {
        if (/\b(?:memory_save|user_profile|remember|gobidgroup_note)\b/.test(code)) memoryWrites += 1;
        if (/\b(?:edit_file|write_file)\b/.test(code)) edited.add(`program:${part.id}`);
        continue;
      }
      const name = effectiveToolName(part.name, part.input);
      if (SAVE_TOOLS.test(name)) { memoryWrites += 1; continue; }
      if (!EDIT_TOOLS.test(name)) continue;
      const args = part.name === name ? part.input : part.input["args"];
      const path = args && typeof args === "object" ? (args as Record<string, unknown>)["path"] : undefined;
      edited.add(typeof path === "string" ? path : `call:${part.id}`);
    }
  }
  return { memoryWrites, editedFiles: edited.size, turns };
}

export function turnThreshold(turns: number): number {
  let threshold = 4;
  while (threshold * 2 <= turns) threshold *= 2;
  return threshold;
}

export function persistNudge(input: {
  readonly memoryWrites: number;
  readonly editedFiles: number;
  readonly turns: number;
  readonly profileFacts?: number;
}): string {
  const { memoryWrites, editedFiles, turns } = input;
  if (memoryWrites > 0) return "";
  const worked = editedFiles > 0 || turns >= 4;
  if (!worked) return "";
  const what = editedFiles > 0
    ? `Hai toccato ${editedFiles} file`
    : `Questa conversazione ha superato ${turnThreshold(turns)} turni`;
  return `${what} e in memoria non e' finito niente. Se resta una decisione che vale domani `
    + "(perche' una strada e' stata scartata, un vincolo scoperto, una preferenza espressa), "
    + "scrivila prima di chiudere: memory_save per cio' che vale nelle prossime sessioni del progetto, "
    + "gobidgroup_note per il lavoro in corso, user_profile per cio' che riguarda la persona. "
    + "Se non c'e' nulla da ricordare, procedi senza dirlo.";
}
