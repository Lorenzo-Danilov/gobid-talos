import type { Tool } from "../core/types.js";
import { isRecord, stringOrEmpty } from "../core/values.js";
import { normalizeRequirements, requirementsMax } from "../gobidgroup/requirements.js";
import { agreeVision, blockingCriteria, closeVision, currentVision, saveVision, settleCriteria, type CriterionProof } from "../gobidgroup/task-vision.js";
import type { Vision } from "../gobidgroup/vision.js";
import { toolFailure } from "./tool-result.js";

function describe(vision: Vision): string {
  const open = blockingCriteria(vision);
  return JSON.stringify({ goal: vision.goal, value: vision.value.statement,
    requirements: vision.features.map(({ id, title, priority, status }) => ({ id, text: title, priority, done: status === "built" })),
    criteria: vision.readiness, open: open.map(criterion => criterion.id), closed: vision.readiness.length - vision.readiness.filter(criterion => !criterion.met).length, total: vision.readiness.length,
    next: open.length ? "Lavora sui criteri aperti; chiudili con met e una prova osservata." : "Tutti i criteri necessari sono chiusi." });
}

function proofs(raw: unknown): readonly CriterionProof[] | string {
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) return "met deve essere un array di {id, evidence}";
  const list = raw.map(item => isRecord(item) ? { id: stringOrEmpty(item["id"]).trim(), evidence: stringOrEmpty(item["evidence"]).trim() } : { id: "", evidence: "" });
  return list.every(proof => proof.id && proof.evidence) ? list : "ogni criterio chiuso richiede id ed evidence: comando eseguito, file o esito osservato";
}

export const gobidgroupVisionTool: Tool = {
  name: "gobidgroup_vision",
  execution: "serial",
  description: "Visione del lavoro: obiettivo finale, valore per l'utente e requisiti con criteri di accettazione verificabili. "
    + "Per un lavoro ampio fissala prima di pianificare con goal, value e requirements, ricavati dalla richiesta senza inventare. "
    + "Durante il lavoro chiudi i criteri con met e la prova osservata, oppure riaprili con reopen. "
    + "Rimandare goal e requirements aggiorna la visione e conserva i criteri invariati gia' chiusi. close=true la elimina se il lavoro e' superato. "
    + "Senza argomenti la legge. A fine lavoro Talos controlla i criteri ancora aperti. Non serve per domande o richieste da un passo.",
  schema: {
    type: "object",
    properties: {
      goal: { type: "string", description: "obiettivo finale dell'utente" },
      value: { type: "string", description: "perche' conta: cosa cambia per chi lo usa" },
      requirements: { type: "array", description: "requisiti osservabili", items: { type: "object", properties: {
        text: { type: "string" }, priority: { type: "string", enum: ["must", "should", "could"] },
        criteria: { type: "array", items: { type: "string" }, description: "condizioni vere o false che provano il requisito" },
      }, required: ["text"] } },
      met: { type: "array", description: "criteri verificati", items: { type: "object", properties: {
        id: { type: "string", description: "id del criterio, es. R1.2" }, evidence: { type: "string", description: "prova osservata" },
      }, required: ["id", "evidence"] } },
      reopen: { type: "array", items: { type: "string" }, description: "id dei criteri da riaprire" },
      close: { type: "boolean", description: "elimina la visione" },
    },
  },
  handler: async (input, ctx) => {
    if (!ctx.sessionDir || !ctx.sessionId || ctx.kingdom) return toolFailure("la visione appartiene alla chat principale: riferisci al coordinatore i criteri verificati");
    const { sessionDir, sessionId } = ctx;
    if (input["close"] === true) return closeVision(sessionDir, sessionId) ? "visione eliminata" : "nessuna visione da eliminare";
    const met = proofs(input["met"]);
    if (typeof met === "string") return toolFailure(met);
    const reopen = Array.isArray(input["reopen"]) ? input["reopen"].map(String) : [];
    const before = currentVision(sessionDir, sessionId), requirements = normalizeRequirements(input["requirements"], requirementsMax(ctx.env ?? process.env));
    const goal = stringOrEmpty(input["goal"]).trim() || (requirements.length ? before?.goal ?? "" : "");
    if (goal && !requirements.length) return toolFailure("indica requirements: almeno un requisito con criteri verificabili");
    if (requirements.length && !goal) return toolFailure("indica goal: l'obiettivo finale dell'utente");
    const agreed = goal ? agreeVision({ goal, value: stringOrEmpty(input["value"]).trim() || (before?.goal === goal ? before.value : ""), requirements }, before) : before;
    if (!agreed) return met.length || reopen.length ? toolFailure("nessuna visione: fissala prima con goal e requirements") : "nessuna visione fissata per questo lavoro";
    const known = new Set(agreed.readiness.map(criterion => criterion.id));
    const unknown = [...met.map(proof => proof.id), ...reopen].filter(id => !known.has(id.trim().toUpperCase()));
    if (unknown.length) return toolFailure(`criteri inesistenti: ${unknown.join(", ")}; disponibili: ${[...known].join(", ")}`);
    if (!goal && !met.length && !reopen.length) return describe(agreed);
    return describe(saveVision(sessionDir, sessionId, settleCriteria(agreed, met, reopen)));
  },
};
