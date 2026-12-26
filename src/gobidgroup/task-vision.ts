import { quoteSlice } from "../core/text.js";
import type { ObjectiveDecision } from "./objective-revision.js";
import { decideObjective } from "./objective-revision.js";
import { requirementsEnabled, type Requirement, type RequirementChecklist, type RequirementPriority } from "./requirements.js";
import { createVision, GobidGroupVisionStore, type FeaturePriority, type ReadinessCriterion, type Vision, type VisionFeature, type VisionValue } from "./vision.js";

const TASK = "main", SHOWN_CRITERIA = 16;
const TO_FEATURE: Readonly<Record<RequirementPriority, FeaturePriority>> = { must: "core", should: "important", could: "optional" };
const TO_REQUIREMENT: Readonly<Record<FeaturePriority, RequirementPriority>> = { core: "must", important: "should", optional: "could" };

export interface CriterionProof { readonly id: string; readonly evidence: string }
export interface VisionProposal { readonly goal: string; readonly value: string | VisionValue; readonly requirements: readonly Requirement[] }

export const requirementOf = (criterionId: string): string => criterionId.replace(/\.[^.]*$/, "");
const sameText = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase();

function withFeatureStatus(vision: Vision): Vision {
  const features = vision.features.map((feature): VisionFeature => {
    if (feature.status === "dropped") return feature;
    const own = vision.readiness.filter(criterion => requirementOf(criterion.id) === feature.id);
    return { ...feature, status: own.length > 0 && own.every(criterion => criterion.met) ? "built" : "agreed" };
  });
  return { ...vision, features };
}

export function agreeVision(proposal: VisionProposal, previous?: Vision): Vision {
  const known = previous && sameText(previous.goal, proposal.goal) ? previous.readiness : [];
  const readiness = proposal.requirements.flatMap((requirement, index) => (requirement.criteria.length ? requirement.criteria : [{ id: "", text: requirement.text }])
    .map((criterion, position): ReadinessCriterion => {
      const before = known.find(item => sameText(item.text, criterion.text));
      return { id: `R${index + 1}.${position + 1}`, text: criterion.text, met: before?.met === true, ...(before?.met && before.evidence ? { evidence: before.evidence } : {}) };
    }));
  return withFeatureStatus(createVision({ taskId: TASK, goal: proposal.goal, value: proposal.value, readiness,
    features: proposal.requirements.map((requirement, index) => ({ id: `R${index + 1}`, title: requirement.text, priority: TO_FEATURE[requirement.priority] })) }));
}

export function settleCriteria(vision: Vision, proofs: readonly CriterionProof[], reopened: readonly string[] = []): Vision {
  const proven = new Map(proofs.map(proof => [proof.id.trim().toUpperCase(), proof.evidence.trim()]));
  const reopen = new Set(reopened.map(id => id.trim().toUpperCase()));
  return withFeatureStatus({ ...vision, readiness: vision.readiness.map((criterion): ReadinessCriterion => {
    const { id, text } = criterion, evidence = proven.get(id);
    if (reopen.has(id)) return { id, text, met: false };
    return evidence ? { id, text, met: true, evidence } : criterion;
  }) });
}

export function blockingCriteria(vision: Vision): readonly ReadinessCriterion[] {
  const optional = new Set(vision.features.filter(feature => feature.priority === "optional" || feature.status === "dropped").map(feature => feature.id));
  return vision.readiness.filter(criterion => !criterion.met && !optional.has(requirementOf(criterion.id)));
}

export function openChecklist(vision: Vision): RequirementChecklist {
  const open = blockingCriteria(vision);
  return { goal: vision.goal, requirements: vision.features.flatMap((feature): readonly Requirement[] => {
    const criteria = open.filter(criterion => requirementOf(criterion.id) === feature.id);
    return criteria.length ? [{ id: feature.id, text: feature.title, priority: TO_REQUIREMENT[feature.priority], criteria: criteria.map(({ id, text }) => ({ id, text })) }] : [];
  }) };
}

export function reviseObjective(vision: Vision, missing: readonly string[]): ObjectiveDecision {
  const checklist = openChecklist(vision);
  return decideObjective({ checklist, verdict: { complete: missing.length === 0 && !checklist.requirements.some(requirement => requirement.priority === "must"),
    unmetRequirements: [...checklist.requirements.map(requirement => requirement.id), ...missing] } });
}

export function currentVision(sessionDir: string, sessionId: string): Vision | undefined {
  return GobidGroupVisionStore.open(sessionDir, sessionId).get(TASK);
}

export function saveVision(sessionDir: string, sessionId: string, vision: Vision): Vision {
  return GobidGroupVisionStore.open(sessionDir, sessionId).set({ ...vision, updatedAt: new Date().toISOString() });
}

export function closeVision(sessionDir: string, sessionId: string): boolean {
  return GobidGroupVisionStore.open(sessionDir, sessionId).remove(TASK);
}

export function visionTouchedSince(sessionDir: string, sessionId: string, since: number): Vision | undefined {
  const vision = currentVision(sessionDir, sessionId);
  return vision && Date.parse(vision.updatedAt) >= since ? vision : undefined;
}

export function openVisionBlock(vision: Vision | undefined): string {
  if (!vision) return "";
  const open = blockingCriteria(vision);
  if (!open.length) return "";
  return ["[GOBIDGROUP_VISION]", `@obiettivo[finale]: "${quoteSlice(vision.goal, 240)}"`,
    ...(vision.value.statement ? [`@valore[perche]: "${quoteSlice(vision.value.statement, 160)}"`] : []),
    ...open.slice(0, SHOWN_CRITERIA).map(criterion => `@${criterion.id}[aperto]: ${quoteSlice(criterion.text, 160)}`),
    `@stato[criteri]: ${vision.readiness.length - open.length}/${vision.readiness.length} chiusi${open.length > SHOWN_CRITERIA ? `, altri ${open.length - SHOWN_CRITERIA} con gobidgroup_vision` : ""}`,
    "@uso[regola]: vale per il lavoro a cui si riferisce; chiudi un criterio con gobidgroup_vision solo dopo averlo verificato"].join("\n");
}

export const VISION_REMINDER = "[TALOS_VISION]\nLa richiesta e' ampia. Prima di costruire fissa con gobidgroup_vision obiettivo, valore e requisiti con criteri verificabili, "
  + "ricavandoli dalla richiesta senza inventare; poi pianifica. Se e' solo una domanda o un lavoro da un passo, ignora questo promemoria.";

export function wantsVisionReminder(options: { readonly env: NodeJS.ProcessEnv; readonly big: boolean; readonly available: boolean; readonly vision: Vision | undefined }): boolean {
  return requirementsEnabled(options.env) && options.big && options.available && !(options.vision && blockingCriteria(options.vision).length);
}
