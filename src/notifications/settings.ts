import { readFileSync } from "node:fs";
import { envSwitch } from "../core/saved-switch.js";
import { saveGlobalSettings } from "../core/settings.js";
import { isRecord } from "../core/values.js";
import type { NotificationStyle } from "./platform.js";
import { globalConfigPath } from "../core/global-config-file.js";
import { notificationMethod, type NotificationMethod } from "./terminal.js";

export interface NotificationSettings {
  readonly enabled: boolean;
  readonly sound: boolean;
  readonly style: NotificationStyle;
  readonly forcedByEnv: boolean;
  readonly method: NotificationMethod;
  readonly methodForced: boolean;
}

export const DEFAULT_NOTIFICATION_SETTINGS: NotificationSettings = { enabled: true, sound: true, style: "talos", forcedByEnv: false, method: "auto", methodForced: false };

function storedBlock(env: NodeJS.ProcessEnv): Record<string, unknown> {
  const path = globalConfigPath(env);
  if (!path) return {};
  try {
    const parsed: unknown = JSON.parse(readFileSync(path, "utf8").replace(/^\uFEFF/, ""));
    return isRecord(parsed) && isRecord(parsed["notifications"]) ? parsed["notifications"] : {};
  } catch {
    return {};
  }
}

export function readNotificationSettings(env: NodeJS.ProcessEnv): NotificationSettings {
  const stored = storedBlock(env), forced = envSwitch(env["TALOS_NOTIFICATIONS"]), method = notificationMethod(env["TALOS_NOTIFICATION_METHOD"]);
  return {
    enabled: forced ?? (typeof stored["enabled"] === "boolean" ? stored["enabled"] : DEFAULT_NOTIFICATION_SETTINGS.enabled),
    sound: typeof stored["sound"] === "boolean" ? stored["sound"] : DEFAULT_NOTIFICATION_SETTINGS.sound,
    style: stored["style"] === "system" ? "system" : DEFAULT_NOTIFICATION_SETTINGS.style,
    forcedByEnv: forced !== undefined,
    method: method ?? notificationMethod(stored["method"]) ?? DEFAULT_NOTIFICATION_SETTINGS.method,
    methodForced: method !== undefined,
  };
}

export function saveNotificationSettings(env: NodeJS.ProcessEnv, patch: { readonly enabled?: boolean; readonly sound?: boolean; readonly style?: NotificationStyle; readonly method?: NotificationMethod }): boolean {
  return saveGlobalSettings(env, { notifications: patch });
}
