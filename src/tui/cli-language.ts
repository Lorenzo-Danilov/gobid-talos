import { languagePreference } from "./language-choice.js";
import type { Language } from "./locales.js";
import { leggiOnboarding } from "./onboarding.js";
import { systemLanguage } from "./system-language.js";

export function cliLanguage(env: NodeJS.ProcessEnv): Language {
  const preference = languagePreference(leggiOnboarding(env), env);
  return preference === "system" ? systemLanguage(env) : preference;
}
