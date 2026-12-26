import type { Message } from "./types.js";

const LOADERS = new Set(["skill_load", "skill_invoke", "execute", "tool_invoke"]);
const HEADING = /^# Skill: ([\p{L}\p{N}][\p{L}\p{N}._:-]{0,99})$/gmu;
const NOTE = /\[SKILL_ACCORCIATE\]\n(\[[^\n]*\])\n/;
const VALID_NAME = /^[\p{L}\p{N}][\p{L}\p{N}._:-]{0,99}$/u;
const MAX_LISTED = 20;

function headings(text: string): string[] {
  return [...text.matchAll(HEADING)].map((match) => match[1]!);
}

export function loadedSkills(messages: readonly Message[]): readonly string[] {
  const loaders = new Set<string>();
  const names: string[] = [];
  for (const message of messages) for (const part of message.modelContent ?? message.content) {
    if (part.type === "tool_call" && LOADERS.has(part.name)) loaders.add(part.id);
    else if (part.type === "tool_result" && !part.isError && loaders.has(part.callId)) names.push(...headings(part.output));
    else if (part.type === "text" && message.role === "user" && part.text.startsWith("# Skill: ")) names.push(...headings(part.text.split("\n", 1)[0]!));
  }
  return [...new Set(names)];
}

function previouslyShortened(summary: string | undefined): readonly string[] {
  const listed = summary && NOTE.exec(summary)?.[1];
  if (!listed) return [];
  try {
    const names: unknown = JSON.parse(listed);
    return Array.isArray(names) ? names.filter((name): name is string => typeof name === "string" && VALID_NAME.test(name)) : [];
  } catch {
    return [];
  }
}

export function shortenedSkillsNote(summarized: readonly Message[], kept: readonly Message[], previousSummary?: string): string {
  const complete = new Set(loadedSkills(kept));
  const names = [...new Set([...loadedSkills(summarized), ...previouslyShortened(previousSummary)])].filter((name) => !complete.has(name));
  if (!names.length) return "";
  const more = names.length > MAX_LISTED ? ` Altre ${names.length - MAX_LISTED} non sono elencate.` : "";
  return `[SKILL_ACCORCIATE]\n${JSON.stringify(names.slice(0, MAX_LISTED))}\nLe istruzioni complete di queste skill non sono piu' nel contesto: ne resta solo il riassunto.${more} Prima di seguirne ancora una, ricaricala con skill_load.\n[/SKILL_ACCORCIATE]`;
}
