import type { Language } from "./locales.js";
import { TRANSLATIONS } from "./i18n-catalog.js";
import { setInterfaceTranslator } from "../core/translator.js";
export { systemLanguage } from "./system-language.js";
export { SUPPORTED_LANGUAGES, LANGUAGES, normalizeLanguage } from "./locales.js";

let language: Language = "it";
export function setLanguage(value: Language): void { language = value; }
export function getLanguage(): Language { return language; }
export function tr(italian: string, english: string, values?: Readonly<Record<string, string | number>>): string {
  const translated = language === "it" ? italian : language === "en" ? english : TRANSLATIONS.get(english)?.[language] ?? english;
  return values ? translated.replace(/\{(\w+)\}/g, (match, key: string) => String(values[key] ?? match)) : translated;
}
setInterfaceTranslator(tr);
