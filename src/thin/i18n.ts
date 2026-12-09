import { THIN_TRANSLATIONS } from "../tui/i18n-thin-catalog.js";
import { languagePreference } from "../tui/language-choice.js";
import type { Language } from "../tui/locales.js";
import { leggiOnboarding } from "../tui/onboarding.js";
import { systemLanguage } from "../tui/system-language.js";

const TABLE: ReadonlyMap<string, Readonly<{ es: string; de: string }>> = new Map(THIN_TRANSLATIONS.map(([english, es, de]) => [english, { es, de }]));
let language: Language = "it";

export function setThinLanguage(value: Language): void { language = value; }

export function initializeThinLanguage(env: NodeJS.ProcessEnv): Language {
  const preference = languagePreference(leggiOnboarding(env), env);
  language = preference === "system" ? systemLanguage(env) : preference;
  return language;
}

export function tr(italian: string, english: string, values?: Readonly<Record<string, string | number>>): string {
  const translated = language === "it" ? italian : language === "en" ? english : TABLE.get(english)?.[language] ?? english;
  return values ? translated.replace(/\{(\w+)\}/g, (match, key: string) => String(values[key] ?? match)) : translated;
}
