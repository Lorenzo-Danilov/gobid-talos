import { compactToolSystem } from "../core/config.js";
import { CAPABILITY_AUTHORING_GUIDANCE } from "../plugins/authoring-guidance.js";
import { SKILL_AUTHORING_GUIDANCE } from "../skills/skills.js";

export const AUTHORING_FAMILIES: ReadonlySet<string> = new Set(["skills", "plugins", "mcp", "hooks"]);

export const DEFERRED_AUTHORING_POINTER = [
  "# Skill, plugin, MCP e hook",
  "Per creare, installare o gestire skill, plugin, MCP o hook fai resolve sulle famiglie skills, plugins, mcp o hooks: la risposta porta i contratti e la guida operativa nel campo guide. Seguila e verifica il risultato reale.",
].join("\n");

export function authoringFamilies(capabilities: Iterable<string>): string[] {
  return [...new Set([...capabilities].map(capability => capability.split(".")[0]!).filter(family => AUTHORING_FAMILIES.has(family)))];
}

export function authoringGuide(families: Iterable<string>): string | undefined {
  const wanted = new Set([...families].filter(family => AUTHORING_FAMILIES.has(family)));
  if (!wanted.size) return undefined;
  const parts = [...(wanted.has("skills") ? [SKILL_AUTHORING_GUIDANCE] : []), compactToolSystem(CAPABILITY_AUTHORING_GUIDANCE)];
  return parts.join("\n\n");
}

export function authoringSystemBlock(compact: boolean, skillsDisabled: boolean): string {
  if (compact) return DEFERRED_AUTHORING_POINTER;
  return [skillsDisabled ? "" : SKILL_AUTHORING_GUIDANCE, CAPABILITY_AUTHORING_GUIDANCE].filter(Boolean).join("\n\n");
}
