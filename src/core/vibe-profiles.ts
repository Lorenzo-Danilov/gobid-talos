import { join } from "node:path";
import { talosConfigDir } from "./env-paths.js";
import { readConfigObject, updateConfigObject } from "./config-storage.js";

export interface VibeProfile {
  readonly id: `custom-${string}`;
  readonly label: string;
  readonly summary: string;
  readonly instructions: string;
  readonly checks: string;
}
function file(env: NodeJS.ProcessEnv): string {
  if (env["TALOS_NO_GLOBAL_CONFIG"] === "1") throw new Error("Configurazione globale disattivata.");
  return join(talosConfigDir(env), "config.json");
}
function validate(profile: VibeProfile): VibeProfile {
  if (!/^custom-[a-z0-9][a-z0-9-]{0,50}$/.test(profile.id)) throw new Error("ID del profilo non valido.");
  const { label, summary, instructions, checks } = profile;
  if (![label, summary, instructions, checks].every(value => typeof value === "string" && !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value))) throw new Error("Testo del profilo non valido.");
  if (!label.trim() || label.length > 80 || summary.length > 240 || !instructions.trim() || instructions.length > 6000 || checks.length > 2000)
    throw new Error("Inserisci nome e istruzioni rispettando i limiti del pannello.");
  return { id: profile.id, label: label.trim(), summary: summary.trim(), instructions: instructions.trim(), checks: checks.trim() };
}
export function loadVibeProfiles(env: NodeJS.ProcessEnv = process.env): readonly VibeProfile[] {
  try {
    const raw = readConfigObject(file(env))["vibeProfiles"];
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return [];
    return Object.entries(raw).flatMap(([id, value]) => {
      try { return [validate({ ...(value as VibeProfile), id: id as VibeProfile["id"] })]; } catch { return []; }
    });
  } catch { return []; }
}
export function saveVibeProfile(env: NodeJS.ProcessEnv, input: VibeProfile, createOnly = false): void {
  const profile = validate(input);
  updateConfigObject(file(env), current => {
    const saved = current["vibeProfiles"];
    const profiles = saved && typeof saved === "object" && !Array.isArray(saved) ? saved as Record<string, unknown> : {};
    if (createOnly && Object.hasOwn(profiles, profile.id)) throw new Error("Esiste già un profilo con questo nome.");
    return { ...current, vibeProfiles: { ...profiles, [profile.id]: profile } };
  });
}
export function deleteVibeProfile(env: NodeJS.ProcessEnv, id: string): void {
  updateConfigObject(file(env), current => {
    const profiles = { ...(current["vibeProfiles"] as Record<string, unknown> ?? {}) };
    delete profiles[id];
    return { ...current, vibeProfiles: profiles, ...(current["vibeMode"] === id ? { vibeMode: "classic" } : {}) };
  });
}
