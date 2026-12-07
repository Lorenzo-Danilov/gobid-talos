import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { talosConfigDir } from "../core/env-paths.js";
import { LANGUAGES, normalizeLanguage, normalizePreference, type Language, type LanguagePreference } from "./locales.js";

export type Lingua = Language;

export const LINGUE = LANGUAGES;

export const TERMINI_VERSIONE = "2026-08";
export const LINK_TERMINI = "https://gobidgroup.com/terms";
export const LINK_PRIVACY = "https://gobidgroup.com/privacy";

export interface StatoOnboarding {
  readonly lingua?: Lingua;
  readonly languagePreference?: LanguagePreference;
  readonly terminiVersione?: string;
  readonly terminiQuando?: string;
}

function onboardingPath(env: NodeJS.ProcessEnv): string | null {
  if (env["TALOS_NO_GLOBAL_CONFIG"] === "1") return null;
  return join(talosConfigDir(env), "onboarding.json");
}

export function leggiOnboarding(env: NodeJS.ProcessEnv): StatoOnboarding {
  const path = onboardingPath(env);
  if (!path || !existsSync(path)) return {};
  try {
    const raw = JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
    const lingua = normalizeLanguage(raw["lingua"]);
    const languagePreference = normalizePreference(raw["languagePreference"]);
    return {
      ...(lingua ? { lingua } : {}),
      ...(languagePreference ? { languagePreference } : {}),
      ...(typeof raw["terminiVersione"] === "string" ? { terminiVersione: raw["terminiVersione"] } : {}),
      ...(typeof raw["terminiQuando"] === "string" ? { terminiQuando: raw["terminiQuando"] } : {}),
    };
  } catch {
    return {};
  }
}

export function salvaOnboarding(env: NodeJS.ProcessEnv, stato: StatoOnboarding): boolean {
  const path = onboardingPath(env);
  if (!path) return false;
  try {
    mkdirSync(talosConfigDir(env), { recursive: true });
    writeFileSync(path, JSON.stringify(stato), "utf8");
    return true;
  } catch {
    return false;
  }
}

export function serveLingua(stato: StatoOnboarding): boolean {
  return !stato.lingua;
}

export function serveTermini(stato: StatoOnboarding): boolean {
  return stato.terminiVersione !== TERMINI_VERSIONE;
}

export function consensoAffermativo(risposta: string, lingua: Lingua): boolean {
  const r = risposta.trim().toLowerCase();
  if (lingua === "en") return r === "yes" || r === "y";
  if (lingua === "es") return r === "sí" || r === "si" || r === "s";
  if (lingua === "de") return r === "ja" || r === "j";
  return r === "si" || r === "sì" || r === "s";
}

export interface TestiIngresso {
  readonly byline: string;
  readonly linguaTitolo: string;
  readonly linguaPrompt: string;
  readonly linguaNonValida: string;
  readonly terminiTitolo: string;
  readonly terminiCorpo: string;
  readonly terminiEtichetta: string;
  readonly privacyEtichetta: string;
  readonly terminiDomanda: string;
  readonly terminiRifiutati: string;
}

export const TESTI: Readonly<Record<Lingua, TestiIngresso>> = {
  es: {
    byline: "by GobidGroup", linguaTitolo: "Idioma", linguaPrompt: "opción",
    linguaNonValida: "opción no válida: indica el número del idioma.",
    terminiTitolo: "Términos y condiciones",
    terminiCorpo: "Al continuar aceptas los Términos de servicio y la Política de privacidad de GobidGroup.",
    terminiEtichetta: "Términos", privacyEtichetta: "Privacidad", terminiDomanda: "¿aceptas? [sí/no]",
    terminiRifiutati: "No se puede usar Talos sin aceptar los términos.",
  },
  de: {
    byline: "by GobidGroup", linguaTitolo: "Sprache", linguaPrompt: "Auswahl",
    linguaNonValida: "ungültige Auswahl: Gib die Nummer der Sprache ein.",
    terminiTitolo: "Nutzungsbedingungen",
    terminiCorpo: "Wenn du fortfährst, akzeptierst du die Nutzungsbedingungen und die Datenschutzerklärung von GobidGroup.",
    terminiEtichetta: "Bedingungen", privacyEtichetta: "Datenschutz", terminiDomanda: "akzeptieren? [ja/nein]",
    terminiRifiutati: "Talos kann ohne Zustimmung zu den Bedingungen nicht verwendet werden.",
  },
  it: {
    byline: "by GobidGroup",
    linguaTitolo: "Lingua / Language",
    linguaPrompt: "scelta",
    linguaNonValida: "scelta non valida: indica il numero della lingua.",
    terminiTitolo: "Termini e condizioni",
    terminiCorpo: "Continuando accetti i Termini di servizio e la Privacy Policy di GobidGroup.",
    terminiEtichetta: "Termini",
    privacyEtichetta: "Privacy",
    terminiDomanda: "accetti? [si/no]",
    terminiRifiutati: "senza accettare i termini Talos non puo' essere usato.",
  },
  en: {
    byline: "by GobidGroup",
    linguaTitolo: "Lingua / Language",
    linguaPrompt: "choice",
    linguaNonValida: "invalid choice: enter the language number.",
    terminiTitolo: "Terms and conditions",
    terminiCorpo: "By continuing you accept the GobidGroup Terms of Service and Privacy Policy.",
    terminiEtichetta: "Terms",
    privacyEtichetta: "Privacy",
    terminiDomanda: "accept? [yes/no]",
    terminiRifiutati: "Talos cannot be used without accepting the terms.",
  },
};
