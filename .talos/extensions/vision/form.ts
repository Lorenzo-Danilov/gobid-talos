// Core puro del form Vision: stato, validazione, serializzazione.
//
// Nessuna dipendenza da UI o IO: solo trasformazioni immutabili sul VisionDraft.
// Questo rende il nucleo facilmente testabile e riusabile sia in TUI sia headless.

import type { VisionDraft, VisionFeature, VisionAssetRef } from "./types.js";
import { emptyVision } from "./types.js";

// --- Costruzione e mutazioni immutabili ---------------------------------------

export function newVision(taskId: string): VisionDraft {
  const now = new Date().toISOString();
  return { ...emptyVision(taskId), createdAt: now, updatedAt: now };
}

function touch(v: VisionDraft): VisionDraft {
  return { ...v, updatedAt: new Date().toISOString() };
}

export function setTitle(v: VisionDraft, title: string): VisionDraft {
  return touch({ ...v, title: title.trim() });
}

export function setFinalGoal(v: VisionDraft, finalGoal: string): VisionDraft {
  return touch({ ...v, finalGoal: finalGoal.trim() });
}

export function setValue(v: VisionDraft, value: string): VisionDraft {
  return touch({ ...v, value: value.trim() });
}

let featureSeq = 0;
function nextFeatureId(): string {
  featureSeq += 1;
  return `feat-${Date.now().toString(36)}-${featureSeq}`;
}

export function addFeature(
  v: VisionDraft,
  feature: Omit<VisionFeature, "id"> & { id?: string },
): VisionDraft {
  const f: VisionFeature = {
    id: feature.id ?? nextFeatureId(),
    title: feature.title.trim(),
    description: feature.description?.trim() || undefined,
    priority: feature.priority,
  };
  return touch({ ...v, features: [...v.features, f] });
}

export function removeFeature(v: VisionDraft, id: string): VisionDraft {
  return touch({ ...v, features: v.features.filter((f) => f.id !== id) });
}

export function updateFeature(
  v: VisionDraft,
  id: string,
  patch: Partial<Omit<VisionFeature, "id">>,
): VisionDraft {
  const features = v.features.map((f) =>
    f.id === id
      ? {
          ...f,
          ...patch,
          title: patch.title !== undefined ? patch.title.trim() : f.title,
          description:
            patch.description !== undefined ? patch.description.trim() || undefined : f.description,
        }
      : f,
  );
  return touch({ ...v, features });
}

export function addAsset(v: VisionDraft, asset: VisionAssetRef): VisionDraft {
  // Idempotente sull'id: se gia' presente, sostituisce.
  const others = v.assets.filter((a) => a.id !== asset.id);
  return touch({ ...v, assets: [...others, asset] });
}

export function removeAsset(v: VisionDraft, id: string): VisionDraft {
  return touch({ ...v, assets: v.assets.filter((a) => a.id !== id) });
}

// --- Validazione --------------------------------------------------------------

export interface ValidationIssue {
  readonly field: string;
  readonly message: string;
}

export function validateVision(v: VisionDraft): readonly ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  if (!v.taskId.trim()) issues.push({ field: "taskId", message: "taskId mancante" });
  if (!v.title.trim()) issues.push({ field: "title", message: "il titolo e' obbligatorio" });
  if (!v.finalGoal.trim())
    issues.push({ field: "finalGoal", message: "l'obiettivo finale e' obbligatorio" });
  if (!v.value.trim()) issues.push({ field: "value", message: "il valore e' obbligatorio" });
  if (v.features.length === 0)
    issues.push({ field: "features", message: "indica almeno una funzionalita'" });
  v.features.forEach((f, i) => {
    if (!f.title.trim())
      issues.push({ field: `features[${i}].title`, message: "titolo funzionalita' vuoto" });
  });
  return issues;
}

export function isValid(v: VisionDraft): boolean {
  return validateVision(v).length === 0;
}

// --- Serializzazione ----------------------------------------------------------

// Forma JSON canonica del draft (stabile, ordinata) per persistenza/diff.
export function serializeVision(v: VisionDraft): string {
  const ordered = {
    taskId: v.taskId,
    title: v.title,
    finalGoal: v.finalGoal,
    value: v.value,
    features: v.features.map((f) => ({
      id: f.id,
      title: f.title,
      description: f.description ?? null,
      priority: f.priority ?? null,
    })),
    assets: v.assets.map((a) => ({
      id: a.id,
      name: a.name,
      mime: a.mime ?? null,
      source: a.source ?? null,
      size: a.size ?? null,
    })),
    createdAt: v.createdAt ?? null,
    updatedAt: v.updatedAt ?? null,
  };
  return JSON.stringify(ordered, null, 2);
}

export function deserializeVision(json: string): VisionDraft {
  const raw = JSON.parse(json) as Record<string, unknown>;
  const arr = (k: string): unknown[] => (Array.isArray(raw[k]) ? (raw[k] as unknown[]) : []);
  const str = (x: unknown): string => (typeof x === "string" ? x : "");
  const numOpt = (x: unknown): number | undefined => (typeof x === "number" ? x : undefined);
  const strOpt = (x: unknown): string | undefined =>
    typeof x === "string" && x.length ? x : undefined;
  return {
    taskId: str(raw.taskId),
    title: str(raw.title),
    finalGoal: str(raw.finalGoal),
    value: str(raw.value),
    features: arr("features").map((f) => {
      const o = f as Record<string, unknown>;
      return {
        id: str(o.id),
        title: str(o.title),
        description: strOpt(o.description),
        priority: numOpt(o.priority),
      };
    }),
    assets: arr("assets").map((a) => {
      const o = a as Record<string, unknown>;
      return {
        id: str(o.id),
        name: str(o.name),
        mime: strOpt(o.mime),
        source: strOpt(o.source),
        size: numOpt(o.size),
      };
    }),
    createdAt: strOpt(raw.createdAt),
    updatedAt: strOpt(raw.updatedAt),
  };
}

// Riepilogo leggibile della Vision, utile per conferme e widget.
export function summarizeVision(v: VisionDraft): readonly string[] {
  const lines = [
    `Task: ${v.taskId}`,
    `Titolo: ${v.title || "(vuoto)"}`,
    `Obiettivo finale: ${v.finalGoal || "(vuoto)"}`,
    `Valore: ${v.value || "(vuoto)"}`,
    `Funzionalita' (${v.features.length}):`,
  ];
  v.features.forEach((f, i) => {
    const p = f.priority !== undefined ? ` [p${f.priority}]` : "";
    lines.push(`  ${i + 1}. ${f.title}${p}${f.description ? ` - ${f.description}` : ""}`);
  });
  lines.push(`Asset di esempio (${v.assets.length}):`);
  v.assets.forEach((a, i) => {
    lines.push(`  ${i + 1}. ${a.name}${a.mime ? ` (${a.mime})` : ""}`);
  });
  return lines;
}
