import type { CatalogModel } from "../providers/model-catalog.js";
import { modelEfforts } from "../providers/model-effort.js";
import { getLanguage, tr } from "./i18n.js";

export function modelDetail(model: CatalogModel): string {
  const yes = (v: boolean | undefined): string => v === undefined ? "?" : v ? tr("sì", "yes") : tr("no", "no");
  const count = (n: number | undefined): string => n === undefined ? "?" : n.toLocaleString(getLanguage());
  const efforts = modelEfforts(`${model.provider}/${model.id}`, model).filter(Boolean);
  const controls = model.reasoningOptions?.map(o => o.type === "effort" ? `effort ${o.values.join(" / ")}`
    : o.type === "toggle" ? "on/off" : tr("budget token {min}–{max}", "token budget {min}–{max}", { min: o.min ?? "?", max: o.max ?? "?" })).join("; ");
  return [model.name, model.description,
    tr("Contesto {context} · output {output}", "Context {context} · output {output}", { context: count(model.context), output: count(model.outputLimit) }) + (model.inputLimit ? ` · input ${count(model.inputLimit)}` : ""),
    `Reasoning ${yes(model.reasoning)}${controls ? ` (${controls})` : ""}`,
    tr("Effort in Talos: {levels}", "Effort in Talos: {levels}", { levels: efforts.length ? efforts.join(" / ") : tr("predefinito", "default") }),
    tr("Tool {tools} · JSON strutturato {json} · temperatura {temperature}", "Tools {tools} · structured JSON {json} · temperature {temperature}", { tools: yes(model.toolCall), json: yes(model.structuredOutput), temperature: yes(model.temperature) }),
    `Input: ${model.inputModalities.join(", ") || "?"} · output: ${model.outputModalities.join(", ") || "?"}`,
    tr("Allegati {attachments} · pesi aperti {weights}", "Attachments {attachments} · open weights {weights}", { attachments: yes(model.attachment), weights: yes(model.openWeights) }),
    `USD/1M token: ${Object.entries(model.cost).map(([key, value]) => `${key} $${value}`).join(" · ") || tr("non disponibili", "unavailable")}`,
    model.knowledge ? tr("Conoscenze: {date}", "Knowledge cutoff: {date}", { date: model.knowledge }) : "",
    model.releaseDate ? tr("Rilasciato: {date}", "Released: {date}", { date: model.releaseDate }) : "",
    model.updatedAt ? tr("Dati aggiornati: {date}", "Data updated: {date}", { date: model.updatedAt }) : "", model.status,
    tr("Fonte: models.dev · prezzi API di base; fasce, modalità e abbonamenti possono differire", "Source: models.dev · base API prices; tiers, modes and subscriptions may differ"),
  ].filter(Boolean).join("\n");
}
