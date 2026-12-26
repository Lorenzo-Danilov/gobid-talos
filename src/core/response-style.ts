import { saveUserSetting, userSettings } from "./user-setting.js";

export const RESPONSE_STYLES = ["default", "concise", "explanatory", "learning", "formal"] as const;
export type ResponseStyle = typeof RESPONSE_STYLES[number];

const RULES: Readonly<Record<Exclude<ResponseStyle, "default">, string>> = {
  concise: `Answer in as few words as the question allows: the result first, then only what the user needs to act on it.
Skip introductions, recaps and offers of further help. Keep warnings, failed checks and open problems: they are never trimmed.`,
  explanatory: `While you do the work, explain the choices that matter: why this approach, which alternative you left out, how this project does it.
Two or three sentences next to the step they are about, specific to this code and not general theory. The work itself stays complete.`,
  learning: `The user wants to learn by doing. Explain the idea behind each step in plain words, and define a technical term the first time you use it.
When a small part (about 2 to 10 lines) holds a real decision, prepare everything around it, say where it goes and what to weigh, and ask the user to write it.
Offer this at most once per request, never for repetitive code, and do it yourself when the user prefers.`,
  formal: `Write in a neutral, professional register that can be forwarded to a client or a colleague as it is.
Use full sentences and precise terms; no slang, jokes, exclamation marks or first-person asides.`,
};

export function parseResponseStyle(value: unknown): ResponseStyle | undefined {
  const name = typeof value === "string" ? value.trim().toLowerCase() : "";
  return RESPONSE_STYLES.find(style => style === name);
}

export function responseStyle(env: NodeJS.ProcessEnv): ResponseStyle {
  return parseResponseStyle(env["TALOS_RESPONSE_STYLE"]) ?? parseResponseStyle(userSettings(env)["responseStyle"]) ?? "default";
}

export function saveResponseStyle(env: NodeJS.ProcessEnv, style: ResponseStyle): void {
  saveUserSetting(env, "responseStyle", style === "default" ? undefined : style);
}

export function responseStyleBlock(env: NodeJS.ProcessEnv): string {
  const style = responseStyle(env);
  return style === "default" ? "" : `# Reply style: ${style}
${RULES[style]}
This changes how you write to the user, not what you do, check or ask permission for. If an output style from a plugin follows, it wins where the two differ.`;
}
