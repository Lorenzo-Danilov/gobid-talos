import { opendir, readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { loadedSkills } from "../core/compaction-skills.js";
import { estimateTokens } from "../core/token-estimate.js";
import type { Message } from "../core/types.js";
import { skillsSystemBlock, type Skill } from "../skills/skills.js";
import { formatTokenCount } from "./cost-tracker.js";
import { tr } from "./i18n.js";

const MAX_CHATS = 100;
const MAX_FILE_BYTES = 16 * 1024 * 1024;
const MAX_BYTES = 48 * 1024 * 1024;
const SKILL_LINE = /# Skill: |"skill_load"|"skill_invoke"|"execute"|"tool_invoke"/;

export interface SkillWeight { readonly listed: number; readonly loaded: number }

export function skillWeight(skill: Skill): SkillWeight {
  const listed = skill.disableModelInvocation ? 0 : estimateTokens(skillsSystemBlock([skill])) - estimateTokens(skillsSystemBlock([{ ...skill, name: "", description: "" }]));
  return { listed: Math.max(0, listed), loaded: estimateTokens(skill.body) };
}

function messagesIn(text: string): readonly Message[] {
  return text.split("\n").flatMap(line => {
    if (!SKILL_LINE.test(line)) return [];
    try { const message = (JSON.parse(line) as { message?: Message }).message; return Array.isArray(message?.content) ? [message] : []; } catch { return []; }
  });
}

export async function skillUsage(sessionDir: string, signal?: AbortSignal): Promise<ReadonlyMap<string, number>> {
  const files: { readonly path: string; readonly size: number; readonly at: number }[] = [], uses = new Map<string, number>();
  try {
    for await (const entry of await opendir(sessionDir)) {
      if (!entry.isFile() || !entry.name.endsWith(".jsonl") || entry.name.slice(0, -6).includes(".")) continue;
      const path = join(sessionDir, entry.name), info = await stat(path).catch(() => null);
      if (info && info.size <= MAX_FILE_BYTES) files.push({ path, size: info.size, at: info.mtimeMs });
    }
  } catch { return uses; }
  let bytes = 0;
  for (const file of files.sort((a, b) => b.at - a.at).slice(0, MAX_CHATS)) {
    if (signal?.aborted || (bytes += file.size) > MAX_BYTES) break;
    for (const name of loadedSkills(messagesIn(await readFile(file.path, "utf8").catch(() => "")))) uses.set(name, (uses.get(name) ?? 0) + 1);
  }
  return uses;
}

export function skillWeightText(skill: Skill, uses?: ReadonlyMap<string, number>): string {
  const { listed, loaded } = skillWeight(skill), count = uses?.get(skill.name) ?? 0;
  const used = !uses ? "" : count === 0 ? " · " + tr("mai usata nelle ultime chat", "not used in the latest chats") : " · " + (count === 1 ? tr("usata in 1 chat", "used in 1 chat") : tr("usata in {count} chat", "used in {count} chats", { count }));
  return tr("{listed} token sempre, {loaded} quando si usa", "{listed} tokens always, {loaded} when used", { listed: formatTokenCount(listed), loaded: formatTokenCount(loaded) }) + used;
}
