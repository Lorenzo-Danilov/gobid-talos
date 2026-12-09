import { normalizePreference, type LanguagePreference } from "./locales.js";
import type { StatoOnboarding } from "./onboarding.js";

export function languagePreference(state: StatoOnboarding, env: NodeJS.ProcessEnv): LanguagePreference {
  return normalizePreference(env["TALOS_LANGUAGE"]) ?? state.languagePreference ?? state.lingua ?? "system";
}
