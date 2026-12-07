import type { ModTier } from "./mod-engine.js";

export function managedModTiers(env: NodeJS.ProcessEnv): ReadonlyMap<string, ModTier> {
  const raw = env["TALOS_MANAGED_MODS"];
  if (!raw) return new Map();
  let value: unknown;
  try { value = JSON.parse(raw); } catch { throw new Error("TALOS_MANAGED_MODS deve essere un oggetto JSON"); }
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Policy dei mod non valida");
  const result = new Map<string, ModTier>();
  for (const [tier, names] of Object.entries(value)) {
    if (!["prepend", "append"].includes(tier) || !Array.isArray(names) || names.length > 128) throw new Error("Livello gestito dei mod non valido");
    for (const name of names) {
      if (typeof name !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/.test(name) || result.has(name)) throw new Error("Nome duplicato o non valido nella policy dei mod");
      result.set(name, tier as ModTier);
    }
  }
  return result;
}
