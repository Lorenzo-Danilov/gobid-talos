import { readConfigObject } from "./config-storage.js";
import { globalConfigPath } from "./global-config-file.js";

export const SEND_KEYS = ["enter", "ctrl-enter"] as const;
export type SendKey = typeof SEND_KEYS[number];
export type EnterAction = "send" | "send-now" | "newline";

export function parseSendKey(value: unknown): SendKey | undefined {
  return SEND_KEYS.find(key => key === String(value ?? "").trim().toLowerCase());
}

export function savedSendKey(env: NodeJS.ProcessEnv): SendKey {
  const forced = parseSendKey(env["TALOS_SEND_KEY"]), path = globalConfigPath(env);
  if (forced) return forced;
  try { return (path !== null ? parseSendKey(readConfigObject(path)["sendKey"]) : undefined) ?? "enter"; } catch { return "enter"; }
}

export function lineFeedKey(sendKey: SendKey): { readonly shift?: boolean; readonly ctrl?: boolean } {
  return sendKey === "ctrl-enter" ? { ctrl: true } : { shift: true };
}

export function enterAction(sendKey: SendKey, key: { readonly shift?: boolean; readonly ctrl?: boolean; readonly meta?: boolean }, text: string): EnterAction {
  const writable = text.trim() !== "" && !text.trimStart().startsWith("/"), modified = key.ctrl === true || key.meta === true;
  if (key.shift && !modified) return writable ? "newline" : "send";
  if (sendKey === "enter") return modified ? "send-now" : "send";
  return modified || !writable ? "send" : "newline";
}
