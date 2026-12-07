import { sanitizeText } from "../core/text-sanitize.js";


export interface VisionFeatureLike {
  readonly title?: string;
  readonly text?: string;
  readonly priority?: "core" | "important" | "optional" | "must" | "should" | "could" | string;
  readonly status?: "proposed" | "agreed" | "built" | "dropped" | string;
  readonly done?: boolean;
}

export interface VisionValueLike {
  readonly statement?: string;
  readonly beneficiary?: string;
  readonly metric?: string;
}

export interface VisionAssetRefLike {
  readonly id?: string;
  readonly name?: string;
  readonly kind?: "image" | "file" | "snippet" | string;
}

export interface VisionLike {
  readonly id?: string;
  readonly taskId?: string;
  readonly goal?: string;
  readonly finalGoal?: string;
  readonly objective?: string;
  readonly value?: string | VisionValueLike;
  readonly features?: readonly (string | VisionFeatureLike)[];
  readonly constraints?: readonly string[];
  readonly nonGoals?: readonly string[];
  readonly assets?: readonly VisionAssetRefLike[];
  readonly notes?: readonly string[];
}


export interface NormalizedVision {
  readonly finalGoal: string;
  readonly value: string;
  readonly features: readonly string[];
  readonly constraints: readonly string[];
  readonly assets: readonly string[];
  readonly notes: readonly string[];
}

export function visionHasContent(v: NormalizedVision): boolean {
  return Boolean(
    v.finalGoal ||
      v.value ||
      v.features.length ||
      v.constraints.length ||
      v.assets.length ||
      v.notes.length,
  );
}


function oneLine(value: string): string {
  return sanitizeText(value).replace(/\s+/g, " ").trim();
}

function escapeValue(value: string): string {
  return oneLine(value).replace(/"/g, "'");
}

function clip(value: string, max: number): string {
  const s = oneLine(value);
  return s.length > max ? s.slice(0, max - 1).trimEnd() + "…" : s;
}

function firstNonEmpty(...vals: readonly (string | undefined)[]): string {
  for (const v of vals) {
    const t = (v ?? "").trim();
    if (t) return t;
  }
  return "";
}

const KNOWN_PRIORITIES = new Set(["core", "important", "optional", "must", "should", "could"]);

function featureText(f: string | VisionFeatureLike): string {
  if (typeof f === "string") return oneLine(f);
  const status = (f.status ?? "").trim().toLowerCase();
  if (status === "dropped") return "";
  const text = oneLine(f.title ?? f.text ?? "");
  if (!text) return "";
  const pr = (f.priority ?? "").trim().toLowerCase();
  const tag = KNOWN_PRIORITIES.has(pr) ? ` (${pr})` : "";
  const built = f.done || status === "built" ? " [fatto]" : "";
  return `${text}${tag}${built}`;
}

function valueText(value: string | VisionValueLike | undefined): string {
  if (!value) return "";
  if (typeof value === "string") return oneLine(value);
  const stmt = oneLine(value.statement ?? "");
  const extra: string[] = [];
  if (value.beneficiary) extra.push(`per ${oneLine(value.beneficiary)}`);
  if (value.metric) extra.push(`metrica: ${oneLine(value.metric)}`);
  if (!stmt) return extra.join(", ");
  return extra.length ? `${stmt} (${extra.join(", ")})` : stmt;
}

function assetText(a: VisionAssetRefLike): string {
  const name = oneLine(a.name ?? a.id ?? "");
  if (!name) return "";
  const kind = (a.kind ?? "").trim();
  return kind ? `${name} (${kind})` : name;
}

function cleanList(items: readonly string[] | undefined, max: number): readonly string[] {
  if (!items) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of items) {
    const t = oneLine(raw);
    if (!t) continue;
    const key = t.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(t);
    if (out.length >= max) break;
  }
  return out;
}

export function normalizeVision(vision: VisionLike | null | undefined): NormalizedVision {
  if (!vision) {
    return { finalGoal: "", value: "", features: [], constraints: [], assets: [], notes: [] };
  }
  const finalGoal = clip(firstNonEmpty(vision.goal, vision.finalGoal, vision.objective), 240);
  const value = clip(valueText(vision.value), 240);
  const features = cleanList((vision.features ?? []).map(featureText), 8);
  const constraints = cleanList(
    [...(vision.constraints ?? []), ...(vision.nonGoals ?? []).map((g) => `non-goal: ${g}`)],
    6,
  );
  const assets = cleanList((vision.assets ?? []).map(assetText), 6);
  const notes = cleanList(vision.notes ?? [], 4);
  return { finalGoal, value, features, constraints, assets, notes };
}


export interface ImmediateContext {
  readonly goal?: string;
  readonly castle?: string;
  readonly room?: string;
}


export interface LongTermContextInput {
  readonly vision?: VisionLike | null;
  readonly immediate?: ImmediateContext;
}

export function buildLongTermContextBlock(input: LongTermContextInput): string {
  const v = normalizeVision(input.vision);
  if (!visionHasContent(v)) return "";

  const imm = input.immediate ?? {};
  const immGoal = clip(imm.goal ?? "", 200);
  const immCastle = oneLine(imm.castle ?? "");
  const immRoom = oneLine(imm.room ?? "");
  const hasImmediate = Boolean(immGoal || immCastle || immRoom);

  const lines: string[] = [];
  lines.push("[GOBIDGROUP_VISION]");
  lines.push("INDICE");
  lines.push("1 = vision");
  lines.push("2 = immediato");
  lines.push("3 = separazione");
  lines.push("");
  lines.push("DEFINIZIONI");

  lines.push(
    `@vision[finale]: stella_polare, stabile${v.finalGoal ? `, goal="${escapeValue(v.finalGoal)}"` : ""}`,
  );
  if (v.value) lines.push(`@vision[valore]: "${escapeValue(v.value)}"`);
  if (v.features.length) {
    lines.push(`@vision[funzionalita]: ${v.features.map((f) => `"${escapeValue(f)}"`).join(", ")}`);
  }
  if (v.constraints.length) {
    lines.push(`@vision[vincoli]: ${v.constraints.map((c) => `"${escapeValue(c)}"`).join(", ")}`);
  }
  if (v.assets.length) {
    lines.push(`@vision[asset_esempio]: ${v.assets.map((a) => `"${escapeValue(a)}"`).join(", ")}`);
  }
  if (v.notes.length) {
    lines.push(`@vision[note]: ${v.notes.map((n) => `"${escapeValue(n)}"`).join(", ")}`);
  }

  if (hasImmediate) {
    const parts: string[] = ["momentaneo, volatile"];
    if (immGoal) parts.push(`goal="${escapeValue(immGoal)}"`);
    if (immCastle) parts.push(`gruppo="${escapeValue(immCastle)}"`);
    if (immRoom) parts.push(`attivita="${escapeValue(immRoom)}"`);
    lines.push(`@immediato[corrente]: ${parts.join(", ")}`);
  } else {
    lines.push("@immediato[corrente]: momentaneo, volatile, valore=non_specificato");
  }

  lines.push("");
  lines.push("RELAZIONI");
  lines.push(
    "@R1: @immediato[corrente] -> @vision[finale]  [ il goal momentaneo SERVE la visione, non la sostituisce ]",
  );
  lines.push(
    "@R2: @vision[finale] -> @immediato[corrente]  [ la visione ORIENTA ogni passo, resta stabile mentre i goal cambiano ]",
  );
  lines.push("");
  lines.push(
    "OUTPUT: tieni la VISION finale come stella polare stabile e DISTINTA dal goal immediato; ogni decisione di attivita/gruppo deve avvicinare la visione senza confondersi con essa.",
  );

  return lines.join("\n");
}


export function injectLongTermContext(prompt: string, input: LongTermContextInput): string {
  const block = buildLongTermContextBlock(input);
  if (!block) return prompt;
  return `${block}\n\n${prompt}`;
}
