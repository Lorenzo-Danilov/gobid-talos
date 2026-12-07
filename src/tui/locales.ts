export const SUPPORTED_LANGUAGES = ["it", "en", "es", "de"] as const;
export type Language = typeof SUPPORTED_LANGUAGES[number];
export type LanguagePreference = Language | "system";
export const LANGUAGES = [
  { id: "it", nome: "Italiano" }, { id: "en", nome: "English" },
  { id: "es", nome: "Español" }, { id: "de", nome: "Deutsch" },
] as const;

export function normalizeLanguage(value: unknown): Language | undefined {
  if (typeof value !== "string") return undefined;
  const base = value.trim().toLowerCase().split(/[-_.@]/)[0];
  return SUPPORTED_LANGUAGES.find(language => language === base);
}
export function normalizePreference(value: unknown): LanguagePreference | undefined {
  return value === "system" || value === "auto" ? "system" : normalizeLanguage(value);
}
export function detectLanguage(languages: readonly string[]): Language {
  for (const locale of languages) {
    const language = normalizeLanguage(locale);
    if (language) return language;
  }
  return "en";
}
