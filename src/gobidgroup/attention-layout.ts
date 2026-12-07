import type { ContextZone } from "./budget-allocator.js";
import { estimateTokens } from "./budget-allocator.js";

export type ZoneContent = Partial<Record<ContextZone, string>>;

export const ZONE_ORDER: readonly ContextZone[] = [
  "system",
  "mission",
  "vision",
  "memory",
  "evidence",
  "recall",
  "tool",
  "user",
  "tail",
];

const ZONE_HEADER: Readonly<Record<ContextZone, string>> = {
  system: "[CTX:SYSTEM_INVARIANTS]",
  mission: "[CTX:MISSION_ANCHOR]",
  vision: "[CTX:VISION_E_PIANO]",
  memory: "[CTX:MEMORY_PACKET]",
  evidence: "[CTX:EVIDENCE_SLOTS]",
  recall: "[CTX:RECALL_HANDLES]",
  tool: "[CTX:TOOL_STATE]",
  user: "[CTX:USER_TURN]",
  tail: "[CTX:TAIL_ANCHOR]",
};

export function layoutOverheadTokens(zones: readonly ContextZone[]): number {
  return zones.reduce((sum, zone) => sum + estimateTokens(`${ZONE_HEADER[zone]}\n\n\n`), 0);
}

export interface MissionAnchorInput {
  readonly goal: string;
  readonly constraints?: readonly string[];
  readonly success?: string;
}

export function buildMissionAnchor(input: MissionAnchorInput, maxTokens?: number): string {
  if (maxTokens !== undefined) return boundedAnchor([
    ...(input.constraints?.length ? [constraintField("@vincoli[attivi]", input.constraints)] : []),
    ...(input.success ? [{ label: "@successo[definizione]", value: input.success }] : []),
    { label: "@obiettivo[corrente]", value: input.goal, shorten: true },
  ], maxTokens);
  const lines = ["INDICE", "1 = obiettivo", "2 = vincoli", "3 = successo", "", "DEFINIZIONI"];
  lines.push(`@obiettivo[corrente]: "${esc(input.goal)}"`);
  if (input.constraints?.length) {
    lines.push(`@vincoli[attivi]: ${input.constraints.map((c) => `"${esc(c)}"`).join(", ")}`);
  }
  if (input.success) lines.push(`@successo[definizione]: "${esc(input.success)}"`);
  lines.push("", "OUTPUT: tieni questo obiettivo come bussola del turno.");
  return lines.join("\n");
}

export interface TailAnchorInput {
  readonly goal: string;
  readonly constraints?: readonly string[];
  readonly activeDecisions?: readonly string[];
  readonly nextAction?: string;
  readonly recallPolicy?: boolean;
}

export function buildTailAnchor(input: TailAnchorInput, maxTokens?: number): string {
  if (maxTokens !== undefined) return boundedAnchor([
    ...(input.constraints?.length ? [constraintField("@vincoli[ricorda]", input.constraints)] : []),
    ...(input.nextAction ? [{ label: "@azione[adesso]", value: input.nextAction, shorten: true }] : []),
    { label: "@obiettivo[ora]", value: input.goal, shorten: true },
    ...(input.activeDecisions?.length ? [{ label: "@decisioni[attive]", value: input.activeDecisions.join("; ") }] : []),
    ...(input.recallPolicy ? [{ label: "@recall[regola]", value: "Se mancano prove sul passato, usa recall." }] : []),
  ], maxTokens);
  const lines = ["INDICE", "1 = obiettivo", "2 = vincoli", "3 = decisioni", "4 = azione", "", "DEFINIZIONI"];
  lines.push(`@obiettivo[ora]: "${esc(input.goal)}"`);
  if (input.constraints?.length) {
    lines.push(`@vincoli[ricorda]: ${input.constraints.map((c) => `"${esc(c)}"`).join(", ")}`);
  }
  if (input.activeDecisions?.length) {
    lines.push(`@decisioni[attive]: ${input.activeDecisions.map((d) => `"${esc(d)}"`).join(", ")}`);
  }
  if (input.nextAction) lines.push(`@azione[adesso]: "${esc(input.nextAction)}"`);
  if (input.recallPolicy) {
    lines.push("@recall[regola]: se la risposta dipende dal passato e manca tra le prove, usa recall, NON indovinare");
  }
  lines.push("", "OUTPUT: agisci ORA su @azione restando dentro @vincoli e @decisioni.");
  return lines.join("\n");
}

export function assembleLayout(content: ZoneContent): string {
  const blocks: string[] = [];
  for (const zone of ZONE_ORDER) {
    const text = (content[zone] ?? "").trim();
    if (!text) continue;
    blocks.push(`${ZONE_HEADER[zone]}\n${text}`);
  }
  return blocks.join("\n\n");
}

function esc(value: string): string {
  return value.replace(/\s+/g, " ").trim().replace(/"/g, "'");
}

interface AnchorField {
  readonly label: string;
  readonly value: string;
  readonly shorten?: boolean;
  readonly omission?: string;
}

function constraintField(label: string, constraints: readonly string[]): AnchorField {
  return {
    label, value: constraints.join("; "),
    omission: "Vincoli omessi per budget: recuperarli prima di agire.",
  };
}

function boundedAnchor(fields: readonly AnchorField[], maxTokens: number): string {
  let remaining = Math.max(0, Math.floor(maxTokens)) * 4;
  const lines: string[] = [];
  for (const field of fields) {
    const prefix = `${field.label}: "`;
    const overhead = prefix.length + 1 + (lines.length ? 1 : 0);
    const available = remaining - overhead;
    if (available <= 0) continue;
    let value = esc(field.value);
    if (value.length > available) {
      if (field.shorten && available >= 20) value = value.slice(0, available - 1).trimEnd() + "…";
      else if (field.omission && field.omission.length <= available) value = field.omission;
      else continue;
    }
    lines.push(`${prefix}${value}"`);
    remaining -= overhead + value.length;
  }
  return lines.join("\n");
}
