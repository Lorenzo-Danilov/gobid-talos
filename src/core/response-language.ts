import { saveUserSetting, userSettings } from "./user-setting.js";

const NAME = /^[\p{L}\p{M}][\p{L}\p{M} ()-]{1,39}$/u;
const AUTOMATIC = new Set(["auto", "off", "default", "system"]);

export function parseResponseLanguage(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const name = value.trim().replace(/ +/g, " ");
  return AUTOMATIC.has(name.toLowerCase()) ? "auto" : NAME.test(name) ? name : undefined;
}

export function responseLanguage(env: NodeJS.ProcessEnv): string {
  return parseResponseLanguage(env["TALOS_RESPONSE_LANGUAGE"]) ?? parseResponseLanguage(userSettings(env)["responseLanguage"]) ?? "auto";
}

export function saveResponseLanguage(env: NodeJS.ProcessEnv, language: string): void {
  saveUserSetting(env, "responseLanguage", language === "auto" ? undefined : language);
}

function englishName(language: string): string {
  if (!/^[a-z]{2,3}(?:-[a-z]{2,4})?$/i.test(language)) return language;
  try { return new Intl.DisplayNames(["en"], { type: "language", fallback: "none" }).of(language) ?? language; } catch { return language; }
}

export function responseLanguageBlock(env: NodeJS.ProcessEnv): string {
  const language = responseLanguage(env);
  return language === "auto" ? "" : `# Reply language
The user chose ${englishName(language)} for your replies. Write every message to the user in it, whatever language they write in.
This replaces the rule about replying in the user's own language. Code, identifiers, file contents and quoted text keep their language.
An explicit request in the chat for another language wins.`;
}
