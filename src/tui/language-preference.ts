import { getLanguage, setLanguage, systemLanguage } from "./i18n.js";
import { normalizePreference, type Language, type LanguagePreference } from "./locales.js";
import { leggiOnboarding, salvaOnboarding, type StatoOnboarding } from "./onboarding.js";

export function languagePreference(state: StatoOnboarding, env: NodeJS.ProcessEnv): LanguagePreference {
  return normalizePreference(env["TALOS_LANGUAGE"]) ?? state.languagePreference ?? state.lingua ?? "system";
}
export function initializeLanguage(env: NodeJS.ProcessEnv): Language {
  const preference = languagePreference(leggiOnboarding(env), env);
  const language = preference === "system" ? systemLanguage(env) : preference;
  setLanguage(language);
  return language;
}
export function saveLanguagePreference(env: NodeJS.ProcessEnv, preference: LanguagePreference): boolean {
  const language = preference === "system" ? systemLanguage(env) : preference;
  if (!salvaOnboarding(env, { ...leggiOnboarding(env), lingua: language, languagePreference: preference })) return false;
  setLanguage(language);
  return true;
}

export function onboardingLanguage(state: StatoOnboarding, env: NodeJS.ProcessEnv): StatoOnboarding {
  return { ...state, lingua: getLanguage(), languagePreference: languagePreference(state, env) };
}
