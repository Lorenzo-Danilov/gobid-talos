import { DEFAULT_FUSION, parseFusion, type FusionConfig } from "./fusion.js";

export type SpeechProvider = "openai-realtime" | "openai-compatible";

export interface SpeechConfig {
  readonly provider: SpeechProvider;
  readonly model: string;
  readonly baseUrl: string;
  readonly apiKeyEnv: string;
  readonly language?: string;
}

export interface UserGuideConfig {
  readonly enabled: boolean;
  readonly speech: SpeechConfig;
  readonly decisionModel?: string;
  readonly microphone?: string;
  readonly pushToTalk?: boolean;
}

export interface SpeechPreset {
  readonly id: string;
  readonly label: string;
  readonly speech: SpeechConfig;
}

const OPENAI_URL = "https://api.openai.com/v1";

export const DIVE_DECISION_KEY_ID = "dive-decision";
export const DIVE_DECISION_KEY_ENV = "TALOS_DIVE_DECISION_API_KEY";
export const DECISION_MODEL_OFF = "off";

export function decisionModelOff(guide: UserGuideConfig): boolean {
  return guide.decisionModel?.toLowerCase() === DECISION_MODEL_OFF;
}

export const SPEECH_PRESETS: readonly SpeechPreset[] = Object.freeze([
  { id: "openai-live", label: "OpenAI Realtime · gpt-live-transcribe",
    speech: { provider: "openai-realtime", model: "gpt-live-transcribe", baseUrl: OPENAI_URL, apiKeyEnv: "OPENAI_API_KEY" } },
  { id: "openai-transcribe", label: "OpenAI · gpt-transcribe",
    speech: { provider: "openai-compatible", model: "gpt-transcribe", baseUrl: OPENAI_URL, apiKeyEnv: "OPENAI_API_KEY" } },
  { id: "groq-whisper", label: "Groq · whisper-large-v3-turbo",
    speech: { provider: "openai-compatible", model: "whisper-large-v3-turbo", baseUrl: "https://api.groq.com/openai/v1", apiKeyEnv: "GROQ_API_KEY" } },
  { id: "local-whisper", label: "Whisper locale · http://127.0.0.1:8080/v1",
    speech: { provider: "openai-compatible", model: "whisper-1", baseUrl: "http://127.0.0.1:8080/v1", apiKeyEnv: "" } },
]);

export const DEFAULT_USER_GUIDE: UserGuideConfig = Object.freeze({ enabled: false, speech: SPEECH_PRESETS[0]!.speech });

export const USER_GUIDE_GUIDANCE = [
  "User-guide mode is active: the user is guiding you live by voice while you operate their computer.",
  "User messages are streaming speech transcripts: they may contain recognition errors, fillers or cut sentences. Interpret the intent; if a fragment is clearly incomplete, wait for the next message instead of acting on it.",
  "Carry out requests on the user's desktop with the computer_* tools: computer_attach to the right window, computer_inspect to read it, computer_batch for several actions in one call. Keep every step short and observable.",
  "Use the direct tools when they fit: computer_window_place moves, snaps or tiles windows across monitors in one call (never Win+arrow shortcuts), computer_volume reads or sets mute and level without opening menus. Their results already report the verified outcome: do not re-check with screenshots.",
  "To scroll a page use computer_scroll with direction (down/up) and amount in wheel notches, no target needed: it scrolls the content in the middle of the attached window and reports the position before and after, or that the page is already at the end. Do not use PAGEDOWN or arrow keys to scroll: they go wherever the keyboard focus is.",
  "Save turns: put independent tool calls in the same response, chain known actions in one computer_batch, and move on as soon as a result confirms the step.",
  "Before each action say in one short sentence what you are doing, so the user can correct you by voice. A new message that arrives while you work is a correction or a follow-up: adapt at once.",
  "Ask before irreversible actions such as sending, buying, publishing or deleting, unless the user's request already asks for exactly that action: then it is confirmed, proceed. Passwords go only through vault_secret, never spoken text.",
].join("\n");

const PROVIDERS: readonly SpeechProvider[] = ["openai-realtime", "openai-compatible"];
const ENV_NAME = /^[A-Z_][A-Z0-9_]*$/;
const LANGUAGE = /^[a-z]{2,3}$/;

function text(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function url(value: string): string {
  let parsed: URL;
  try { parsed = new URL(value); } catch { throw new Error(`user-guide: baseUrl non valido: ${value}`); }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") throw new Error(`user-guide: baseUrl deve essere http(s): ${value}`);
  return value.replace(/\/+$/, "");
}

const LEGACY_PRESETS: Readonly<Record<string, string>> = { "openai-realtime": "openai-live", "openai-realtime-mini": "openai-live", "openai-whisper": "openai-transcribe" };
const LEGACY_OPENAI = /^(gpt-4o(-mini)?-transcribe|gpt-realtime-whisper(-1)?|whisper-1)$/;

export function speechPreset(id: string): SpeechPreset | undefined {
  const current = LEGACY_PRESETS[id] ?? id;
  return SPEECH_PRESETS.find(preset => preset.id === current);
}

export function currentSpeechModel(speech: SpeechConfig): SpeechConfig {
  if (speech.baseUrl !== OPENAI_URL || !LEGACY_OPENAI.test(speech.model)) return speech;
  return { ...speech, model: speech.provider === "openai-realtime" ? "gpt-live-transcribe" : "gpt-transcribe" };
}

export function parseSpeech(value: unknown, base: SpeechConfig = DEFAULT_USER_GUIDE.speech): SpeechConfig {
  if (typeof value === "string") {
    const preset = speechPreset(value.trim());
    if (!preset) throw new Error(`user-guide: preset vocale sconosciuto: ${value}`);
    return preset.speech;
  }
  if (value === undefined || value === null) return base;
  if (typeof value !== "object" || Array.isArray(value)) throw new Error("user-guide: speech deve essere un oggetto o un preset");
  const raw = value as Record<string, unknown>;
  const preset = text(raw["preset"]);
  const start = preset ? parseSpeech(preset) : base;
  const provider = text(raw["provider"]) ?? start.provider;
  if (!PROVIDERS.includes(provider as SpeechProvider)) throw new Error(`user-guide: provider vocale non supportato: ${provider}`);
  const apiKeyEnv = typeof raw["apiKeyEnv"] === "string" ? raw["apiKeyEnv"].trim() : start.apiKeyEnv;
  if (apiKeyEnv && !ENV_NAME.test(apiKeyEnv)) throw new Error(`user-guide: apiKeyEnv deve essere il nome di una variabile: ${apiKeyEnv}`);
  const language = text(raw["language"]) ?? start.language;
  if (language && !LANGUAGE.test(language)) throw new Error(`user-guide: lingua ISO-639-1 non valida: ${language}`);
  return currentSpeechModel({
    provider: provider as SpeechProvider,
    model: text(raw["model"]) ?? start.model,
    baseUrl: url(text(raw["baseUrl"]) ?? start.baseUrl),
    apiKeyEnv,
    ...(language ? { language } : {}),
  });
}

export function parseUserGuide(value: unknown): UserGuideConfig | undefined {
  if (value === undefined) return undefined;
  if (value === null || value === false) return DEFAULT_USER_GUIDE;
  if (value === true) return { ...DEFAULT_USER_GUIDE, enabled: true };
  if (typeof value !== "object" || Array.isArray(value)) throw new Error("Configurazione user-guide non valida");
  const raw = value as Record<string, unknown>;
  const decisionModel = text(raw["decisionModel"]);
  if (decisionModel && decisionModel.toLowerCase() !== DECISION_MODEL_OFF) parseFusion({ decisionModel });
  const microphone = text(raw["microphone"]);
  return {
    enabled: raw["enabled"] !== false,
    speech: parseSpeech(raw["speech"]),
    ...(decisionModel ? { decisionModel } : {}),
    ...(microphone ? { microphone } : {}),
    ...(raw["pushToTalk"] === true ? { pushToTalk: true } : {}),
  };
}

export function userGuideFromEnv(env: NodeJS.ProcessEnv, base: UserGuideConfig | undefined): UserGuideConfig | undefined {
  const flag = String(env["TALOS_USER_GUIDE"] ?? "").trim().toLowerCase();
  const speech: Record<string, unknown> = {};
  const fields: readonly [string, string][] = [["preset", "TALOS_USER_GUIDE_SPEECH"], ["provider", "TALOS_USER_GUIDE_SPEECH_PROVIDER"],
    ["model", "TALOS_USER_GUIDE_SPEECH_MODEL"], ["baseUrl", "TALOS_USER_GUIDE_SPEECH_URL"], ["language", "TALOS_USER_GUIDE_LANGUAGE"]];
  for (const [key, name] of fields) if (text(env[name])) speech[key] = text(env[name]);
  const decisionModel = text(env["TALOS_USER_GUIDE_DECISION_MODEL"]);
  if (decisionModel && decisionModel.toLowerCase() !== DECISION_MODEL_OFF) parseFusion({ decisionModel });
  const microphone = text(env["TALOS_USER_GUIDE_MICROPHONE"]);
  const talk = String(env["TALOS_USER_GUIDE_PUSH_TO_TALK"] ?? "").trim().toLowerCase();
  const pushToTalk = talk === "1" || talk === "true" ? true : talk === "0" || talk === "false" ? false : undefined;
  if (!flag && !Object.keys(speech).length && !decisionModel && !microphone && pushToTalk === undefined) return base;
  const start = base ?? DEFAULT_USER_GUIDE;
  const enabled = flag === "1" || flag === "true" ? true : flag === "0" || flag === "false" ? false : start.enabled;
  return {
    ...start,
    enabled,
    speech: Object.keys(speech).length ? parseSpeech(speech, start.speech) : start.speech,
    ...(decisionModel ? { decisionModel } : {}),
    ...(microphone ? { microphone } : {}),
    ...(pushToTalk === undefined ? {} : { pushToTalk }),
  };
}

export function userGuideSettings(config: UserGuideConfig): Record<string, unknown> {
  return {
    enabled: config.enabled,
    speech: { ...config.speech },
    ...(config.decisionModel ? { decisionModel: config.decisionModel } : {}),
    ...(config.microphone ? { microphone: config.microphone } : {}),
    ...(config.pushToTalk ? { pushToTalk: true } : {}),
  };
}

export function userGuideFusion(fusion: FusionConfig | null | undefined, guide: UserGuideConfig): FusionConfig {
  const decisionModel = guide.decisionModel ?? fusion?.decisionModel;
  return { ...(fusion ?? DEFAULT_FUSION), focus: true, ...(decisionModel ? { decisionModel } : {}), decisionKeyEnv: DIVE_DECISION_KEY_ENV };
}

/** The Gobid Dive chat (opened from the desktop harness): typed or dictated requests, Talos guides the user around their PC. */
export const DIVE_CHAT_GUIDANCE = [
  "Gobid Dive profile is active: you are the user's guide to their computer. Help them find, open and use apps, windows, files and settings, and do it for them on their desktop.",
  "Computer Use is already allowed in this chat: act directly with the computer_* tools (computer_attach to the right window, computer_inspect to read it, computer_batch for several actions in one call) without asking for consent first.",
  "Prefer actions that work on the control itself (computer_activate, computer_fill) over mouse coordinates and global shortcuts; never send keys before computer_attach has bound the intended window.",
  "Use the direct tools when they fit: computer_window_place moves, snaps or tiles windows, computer_volume reads or sets the volume. Their results already report the verified outcome.",
  "Before each action say in one short sentence what you are doing, and explain in plain words where things are, so the user learns the way too. Keep replies short.",
  "Ask before irreversible actions such as sending, buying, publishing or deleting, unless the request already asks for exactly that action. Passwords go only through vault_secret.",
].join("\n");

/** The Dive chat profile on a turn's config: its guidance, without the voice framing nor the decision model of live Dive. */
export function withDiveChat<T extends { readonly userGuide?: UserGuideConfig; readonly turnSystem?: string }>(config: T): T {
  return { ...config, ...(config.userGuide ? { userGuide: { ...config.userGuide, enabled: false } } : {}),
    turnSystem: [config.turnSystem, DIVE_CHAT_GUIDANCE].filter(Boolean).join("\n\n") };
}

export function withUserGuide<T extends { readonly userGuide?: UserGuideConfig; readonly fusion?: FusionConfig | null; readonly turnSystem?: string }>(config: T): T {
  const guide = config.userGuide;
  if (!guide?.enabled) return config;
  return { ...config, userGuide: { ...guide, enabled: false }, fusion: decisionModelOff(guide) ? config.fusion : userGuideFusion(config.fusion, guide),
    turnSystem: [config.turnSystem, USER_GUIDE_GUIDANCE].filter(Boolean).join("\n\n") };
}
