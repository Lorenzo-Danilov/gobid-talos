import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const RADICE: string = join(dirname(fileURLToPath(import.meta.url)), "..");

export const talosDir = (): string => process.env.TALOS_NOTIFICHE_TALOS_DIR || join(homedir(), ".talos");

export const datiDir = (): string => process.env.TALOS_NOTIFICHE_DIR || join(talosDir(), "notifiche");

export interface Impostazioni {
  attive: boolean;
  suono: boolean;
  secondi: number;
  suonoId?: string;
  suonoNome?: string;
  entrata: string;
  uscita: string;
}

export const ANIMAZIONI: readonly string[] = ["destra", "basso", "dissolvenza", "nessuna"];

export const PREDEFINITE: Impostazioni = { attive: true, suono: true, secondi: 8, entrata: "destra", uscita: "destra" };
export const DURATE: readonly number[] = [4, 6, 8, 12, 20];

const fileImpostazioni = (): string => join(datiDir(), "impostazioni.json");

export function leggiImpostazioni(): Impostazioni {
  try {
    const j: unknown = JSON.parse(readFileSync(fileImpostazioni(), "utf8").replace(/^\uFEFF/, ""));
    if (!j || typeof j !== "object" || Array.isArray(j)) return { ...PREDEFINITE };
    const o = j as Record<string, unknown>;
    const imp: Impostazioni = { ...PREDEFINITE };
    if (typeof o.attive === "boolean") imp.attive = o.attive;
    if (typeof o.suono === "boolean") imp.suono = o.suono;
    if (typeof o.secondi === "number" && Number.isInteger(o.secondi) && o.secondi >= 2 && o.secondi <= 60) imp.secondi = o.secondi;
    if (typeof o.suonoNome === "string") imp.suonoNome = o.suonoNome;
    if (typeof o.suonoId === "string") imp.suonoId = o.suonoId;
    if (typeof o.entrata === "string" && ANIMAZIONI.includes(o.entrata)) imp.entrata = o.entrata;
    if (typeof o.uscita === "string" && ANIMAZIONI.includes(o.uscita)) imp.uscita = o.uscita;
    return imp;
  } catch {
    return { ...PREDEFINITE };
  }
}

export function scriviImpostazioni(imp: Impostazioni): void {
  mkdirSync(datiDir(), { recursive: true });
  const tmp = `${fileImpostazioni()}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(imp, null, 2) + "\n", "utf8");
  renameSync(tmp, fileImpostazioni());
}

export function cambiaImpostazioni(modifica: Partial<Impostazioni>): Impostazioni {
  const imp = { ...leggiImpostazioni(), ...modifica };
  scriviImpostazioni(imp);
  return imp;
}

export function configTalos(): Record<string, unknown> {
  try {
    const j: unknown = JSON.parse(readFileSync(join(talosDir(), "config.json"), "utf8").replace(/^\uFEFF/, ""));
    return j && typeof j === "object" && !Array.isArray(j) ? (j as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}
