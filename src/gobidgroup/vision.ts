import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { MemoryStore } from "./memory-store.js";
import { nowIso, asString } from "../core/values.js";
import { quoteSlice } from "../core/text.js";



export type FeatureStatus = "proposed" | "agreed" | "built" | "dropped";

export type FeaturePriority = "core" | "important" | "optional";

export interface VisionFeature {
  readonly id: string;
  readonly title: string;
  readonly description?: string;
  readonly priority: FeaturePriority;
  readonly status: FeatureStatus;
}

export interface ReadinessCriterion {
  readonly id: string;
  readonly text: string;
  readonly met: boolean;
  readonly evidence?: string;
}

export interface VisionValue {
  readonly statement: string;
  readonly beneficiary?: string;
  readonly metric?: string;
}

export interface Vision {
  readonly version: 1;
  readonly taskId: string;
  readonly goal: string;
  readonly value: VisionValue;
  readonly features: readonly VisionFeature[];
  readonly readiness: readonly ReadinessCriterion[];
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface VisionDraft {
  readonly taskId: string;
  readonly goal: string;
  readonly value: string | VisionValue;
  readonly features?: ReadonlyArray<Partial<VisionFeature> & { readonly title: string }>;
  readonly readiness?: ReadonlyArray<Partial<ReadinessCriterion> & { readonly text: string }>;
}

export const VISION_SCHEMA_VERSION = 1 as const;

const FEATURE_PRIORITIES: ReadonlySet<FeaturePriority> = new Set(["core", "important", "optional"]);
const FEATURE_STATUSES: ReadonlySet<FeatureStatus> = new Set(["proposed", "agreed", "built", "dropped"]);

const MAX_FEATURES = 30;
const MAX_READINESS = 30;

function normalizeFeaturePriority(v: unknown): FeaturePriority {
  const s = asString(v).trim().toLowerCase();
  return FEATURE_PRIORITIES.has(s as FeaturePriority) ? (s as FeaturePriority) : "core";
}

function normalizeFeatureStatus(v: unknown): FeatureStatus {
  const s = asString(v).trim().toLowerCase();
  return FEATURE_STATUSES.has(s as FeatureStatus) ? (s as FeatureStatus) : "agreed";
}

function normalizeFeatures(raw: unknown): readonly VisionFeature[] {
  if (!Array.isArray(raw)) return [];
  const out: VisionFeature[] = [];
  for (const f of raw) {
    const obj = (f ?? {}) as Record<string, unknown>;
    const title = asString(obj["title"]).trim();
    if (!title) continue;
    const id = asString(obj["id"]).trim() || `F${out.length + 1}`;
    const description = asString(obj["description"]).trim();
    out.push({
      id,
      title,
      ...(description ? { description } : {}),
      priority: normalizeFeaturePriority(obj["priority"]),
      status: normalizeFeatureStatus(obj["status"]),
    });
    if (out.length >= MAX_FEATURES) break;
  }
  return out;
}

function normalizeReadiness(raw: unknown): readonly ReadinessCriterion[] {
  if (!Array.isArray(raw)) return [];
  const out: ReadinessCriterion[] = [];
  for (const c of raw) {
    const obj = (c ?? {}) as Record<string, unknown>;
    const text = asString(obj["text"]).trim();
    if (!text) continue;
    const id = asString(obj["id"]).trim() || `RP${out.length + 1}`;
    const evidence = asString(obj["evidence"]).trim();
    out.push({ id, text, met: obj["met"] === true, ...(evidence ? { evidence: evidence.slice(0, 500) } : {}) });
    if (out.length >= MAX_READINESS) break;
  }
  return out;
}

function normalizeValue(raw: unknown): VisionValue {
  if (typeof raw === "string") return { statement: raw.trim() };
  const obj = (raw ?? {}) as Record<string, unknown>;
  const statement = asString(obj["statement"]).trim();
  const beneficiary = asString(obj["beneficiary"]).trim();
  const metric = asString(obj["metric"]).trim();
  return {
    statement,
    ...(beneficiary ? { beneficiary } : {}),
    ...(metric ? { metric } : {}),
  };
}

export interface VisionIssue {
  readonly field: string;
  readonly message: string;
}

export function validateVision(v: Vision): readonly VisionIssue[] {
  const issues: VisionIssue[] = [];
  if (!v.taskId.trim()) issues.push({ field: "taskId", message: "taskId mancante" });
  if (!v.goal.trim()) issues.push({ field: "goal", message: "goal (obiettivo finale) mancante" });
  if (!v.value.statement.trim()) {
    issues.push({ field: "value.statement", message: "valore (perche' conta) mancante" });
  }
  if (v.version !== VISION_SCHEMA_VERSION) {
    issues.push({ field: "version", message: `versione schema attesa ${VISION_SCHEMA_VERSION}` });
  }
  const featIds = new Set<string>();
  for (const f of v.features) {
    if (featIds.has(f.id)) issues.push({ field: `features.${f.id}`, message: "id funzionalita' duplicato" });
    featIds.add(f.id);
  }
  const rpIds = new Set<string>();
  for (const c of v.readiness) {
    if (rpIds.has(c.id)) issues.push({ field: `readiness.${c.id}`, message: "id criterio duplicato" });
    rpIds.add(c.id);
  }
  return issues;
}

export function isVisionValid(v: Vision): boolean {
  return validateVision(v).length === 0;
}

export function createVision(draft: VisionDraft, opts?: { readonly now?: string }): Vision {
  const ts = opts?.now ?? nowIso();
  return {
    version: VISION_SCHEMA_VERSION,
    taskId: asString(draft.taskId).trim(),
    goal: asString(draft.goal).trim(),
    value: normalizeValue(draft.value),
    features: normalizeFeatures(draft.features),
    readiness: normalizeReadiness(draft.readiness),
    createdAt: ts,
    updatedAt: ts,
  };
}

export function parseVision(text: string, opts?: { readonly now?: string }): Vision | null {
  const m = /\{[\s\S]*\}/.exec(text);
  if (!m) return null;
  let root: Record<string, unknown>;
  try {
    root = JSON.parse(m[0]) as Record<string, unknown>;
  } catch {
    return null;
  }
  const ts = opts?.now ?? nowIso();
  const createdAt = asString(root["createdAt"]).trim() || ts;
  const updatedAt = asString(root["updatedAt"]).trim() || ts;
  return {
    version: VISION_SCHEMA_VERSION,
    taskId: asString(root["taskId"]).trim(),
    goal: asString(root["goal"]).trim(),
    value: normalizeValue(root["value"]),
    features: normalizeFeatures(root["features"]),
    readiness: normalizeReadiness(root["readiness"]),
    createdAt,
    updatedAt,
  };
}

export function updateVision(
  v: Vision,
  patch: Partial<Pick<Vision, "goal" | "value" | "features" | "readiness">>,
  opts?: { readonly now?: string },
): Vision {
  return {
    ...v,
    ...(patch.goal !== undefined ? { goal: asString(patch.goal).trim() } : {}),
    ...(patch.value !== undefined ? { value: normalizeValue(patch.value) } : {}),
    ...(patch.features !== undefined ? { features: normalizeFeatures(patch.features) } : {}),
    ...(patch.readiness !== undefined ? { readiness: normalizeReadiness(patch.readiness) } : {}),
    updatedAt: opts?.now ?? nowIso(),
  };
}


export function visionToJSON(v: Vision): string {
  const ordered = {
    version: v.version,
    taskId: v.taskId,
    goal: v.goal,
    value: {
      statement: v.value.statement,
      ...(v.value.beneficiary ? { beneficiary: v.value.beneficiary } : {}),
      ...(v.value.metric ? { metric: v.value.metric } : {}),
    },
    features: v.features.map((f) => ({
      id: f.id,
      title: f.title,
      ...(f.description ? { description: f.description } : {}),
      priority: f.priority,
      status: f.status,
    })),
    readiness: v.readiness.map((c) => ({ id: c.id, text: c.text, met: c.met, ...(c.evidence ? { evidence: c.evidence } : {}) })),
    createdAt: v.createdAt,
    updatedAt: v.updatedAt,
  };
  return JSON.stringify(ordered, null, 2);
}

export function visionFromJSON(json: string, opts?: { readonly now?: string }): Vision | null {
  return parseVision(json, opts);
}

export class GobidGroupVisionStore {
  private visions: Record<string, Vision> = {};

  private memoryStore?: MemoryStore;
  private get memory(): MemoryStore { return this.memoryStore ??= this.openMemory(); }

  private constructor(private readonly file: string, private readonly openMemory: () => MemoryStore) {}

  static open(sessionDir: string, sessionId: string): GobidGroupVisionStore {
    const store = new GobidGroupVisionStore(join(sessionDir, `${sessionId}.vision.json`), () => MemoryStore.open(sessionDir, sessionId));
    if (existsSync(store.file)) {
      try {
        const raw = JSON.parse(readFileSync(store.file, "utf8")) as Record<string, unknown>;
        const out: Record<string, Vision> = {};
        for (const [taskId, val] of Object.entries(raw ?? {})) {
          const parsed = parseVision(JSON.stringify(val));
          if (parsed) out[taskId] = { ...parsed, taskId: parsed.taskId || taskId };
        }
        store.visions = out;
      } catch {
      }
    }
    return store;
  }

  has(taskId: string): boolean {
    return Boolean(this.visions[taskId.trim()]);
  }

  get(taskId: string): Vision | undefined {
    return this.visions[taskId.trim()];
  }

  all(): readonly Vision[] {
    return Object.values(this.visions);
  }

  set(v: Vision): Vision {
    const taskId = v.taskId.trim();
    this.visions = { ...this.visions, [taskId]: { ...v, taskId } };
    this.persist();
    this.memory.append(visionEvent("vision.updated", this.visions[taskId]!));
    return this.visions[taskId]!;
  }

  update(
    taskId: string,
    patch: Partial<Pick<Vision, "goal" | "value" | "features" | "readiness">>,
    opts?: { readonly now?: string },
  ): Vision | undefined {
    const cur = this.visions[taskId.trim()];
    if (!cur) return undefined;
    return this.set(updateVision(cur, patch, opts));
  }

  remove(taskId: string): boolean {
    const id = taskId.trim();
    if (!this.visions[id]) return false;
    const { [id]: _drop, ...rest } = this.visions;
    this.visions = rest;
    this.persist();
    this.memory.append({
      type: "vision.removed",
      domain: "vision",
      subject: id,
      summary: `Vision rimossa: ${id}`,
      body: "",
      terms: [id, "vision", "rimossa"],
      payload: { taskId: id },
    });
    return true;
  }

  private persist(): void {
    mkdirSync(dirname(this.file), { recursive: true });
    const ordered: Record<string, unknown> = {};
    for (const [taskId, v] of Object.entries(this.visions)) {
      ordered[taskId] = JSON.parse(visionToJSON(v));
    }
    writeFileSync(this.file, JSON.stringify(ordered, null, 2) + "\n", "utf8");
  }
}

function visionEvent(type: string, vision: Vision) {
  const features = vision.features.filter((f) => f.status !== "dropped");
  const readiness = vision.readiness;
  return {
    type,
    domain: "vision",
    subject: vision.taskId,
    summary: vision.goal,
    body: buildVisionBlock(vision),
    terms: [
      vision.taskId,
      vision.goal,
      vision.value.statement,
      ...features.flatMap((f) => [f.id, f.title, f.priority, f.status]),
      ...readiness.flatMap((r) => [r.id, r.text, r.met ? "met" : "todo"]),
    ],
    links: [
      ...features.map((f) => ({ rel: "requires", target: f.id, domain: "vision" })),
      ...readiness.map((r) => ({ rel: "readiness", target: r.id, domain: "vision" })),
    ],
    payload: { vision },
  };
}


export interface VisionSummary {
  readonly features: number;
  readonly coreFeatures: number;
  readonly builtFeatures: number;
  readonly readiness: number;
  readonly readinessMet: number;
}

export function visionSummary(v: Vision): VisionSummary {
  const active = v.features.filter((f) => f.status !== "dropped");
  return {
    features: active.length,
    coreFeatures: active.filter((f) => f.priority === "core").length,
    builtFeatures: active.filter((f) => f.status === "built").length,
    readiness: v.readiness.length,
    readinessMet: v.readiness.filter((c) => c.met).length,
  };
}

export interface VisionCompleteness {
  readonly ratio: number;
  readonly productionReady: boolean;
  readonly coreBuilt: number;
  readonly coreTotal: number;
  readonly readinessMet: number;
  readonly readinessTotal: number;
}

export function visionCompleteness(v: Vision): VisionCompleteness {
  const core = v.features.filter((f) => f.priority === "core" && f.status !== "dropped");
  const coreBuilt = core.filter((f) => f.status === "built").length;
  const readinessMet = v.readiness.filter((c) => c.met).length;
  const total = core.length + v.readiness.length;
  const done = coreBuilt + readinessMet;
  const ratio = total === 0 ? 1 : done / total;
  return {
    ratio,
    productionReady: coreBuilt === core.length && readinessMet === v.readiness.length,
    coreBuilt,
    coreTotal: core.length,
    readinessMet,
    readinessTotal: v.readiness.length,
  };
}

const FEATURE_PRIORITY_TAG: Record<FeaturePriority, string> = {
  core: "CORE",
  important: "IMPORTANT",
  optional: "OPTIONAL",
};

export function buildVisionBlock(v: Vision): string {
  if (!v.goal.trim()) return "";
  const featDefs = v.features
    .filter((f) => f.status !== "dropped")
    .map((f) => {
      const desc = f.description ? ` -> ${quoteSlice(f.description, 120)}` : "";
      return `@${f.id}[${FEATURE_PRIORITY_TAG[f.priority]}/${f.status}]: ${quoteSlice(f.title, 160)}${desc}`;
    });
  const rpDefs = v.readiness.map(
    (c) => `@${c.id}[${c.met ? "MET" : "TODO"}]: ${quoteSlice(c.text, 160)}`,
  );
  const valLine = [v.value.statement, v.value.beneficiary && `per ${v.value.beneficiary}`, v.value.metric && `(metrica: ${v.value.metric})`]
    .filter(Boolean)
    .join(" ");
  const comp = visionCompleteness(v);

  return `[GOBIDGROUP_VISION]
INDICE
1 = obiettivo
2 = valore
3 = funzionalita
4 = pronto-produzione

DEFINIZIONI
@obiettivo[finale]: "${quoteSlice(v.goal)}"
@valore[perche]: "${quoteSlice(valLine || "(non specificato)")}"
${featDefs.length ? featDefs.join("\n") : "@funzionalita[nessuna]: -"}
${rpDefs.length ? rpDefs.join("\n") : "@pronto[nessun-criterio]: -"}

RELAZIONI
@R-goal: @obiettivo[finale] -> @valore[perche]  [ il lavoro esiste per realizzare questo valore ]
@R-feat: funzionalita[CORE] -> @obiettivo[finale]  [ le core sono indispensabili all'obiettivo ]
@R-rp: @pronto -> consegna  [ spedibile sse ogni CORE e' built e ogni criterio e' MET ]

OUTPUT: questa e' la Vision condivisa del task; pronto-per-produzione=${comp.productionReady} (core ${comp.coreBuilt}/${comp.coreTotal}, readiness ${comp.readinessMet}/${comp.readinessTotal}).`;
}
