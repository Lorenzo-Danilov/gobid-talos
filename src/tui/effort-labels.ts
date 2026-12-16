import { tr } from "./i18n.js";
import type { ModelEffort } from "../providers/model-effort.js";

export function effortDescriptions(): Readonly<Record<ModelEffort, string>> {
  return {
    "": tr("Impostazione predefinita del provider", "Provider default"),
    none: tr("Reasoning disattivato", "Reasoning disabled"),
    minimal: tr("Ragionamento minimo", "Minimal reasoning"),
    low: tr("Ragionamento leggero", "Light reasoning"),
    medium: tr("Ragionamento intermedio", "Medium reasoning"),
    high: tr("Ragionamento approfondito", "Deep reasoning"),
    xhigh: tr("Ragionamento molto approfondito", "Very deep reasoning"),
    max: tr("Massimo livello disponibile per questo modello", "Highest level available for this model"),
  };
}
