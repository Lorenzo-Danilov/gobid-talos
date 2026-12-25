import { readFileSync } from "node:fs";
import { saveGlobalSettings } from "../core/settings.js";
import { isRecord } from "../core/values.js";
import type { NotificationStyle } from "./platform.js";
import { globalConfigPath } from "../core/global-config-file.js";

export interface NotificationSettings {
  readonly enabled: boolean;
  readonly sound: boolean;
  readonly style: NotificationStyle;
  readonly forcedByEnv: boolean;
}

export const DEFAULT_NOTIFICATION_SETTINGS: NotificationSettings = { enabled: true, sound: true, style: "talos", forcedByEnv: false };

function envSwitch(value: string | undefined): boolean | undefined {
  const normalized = value?.trim().toLowerCase();
  if (!normalized) return undefined;
  if (["1", "true", "on", "yes"].includes(normalized)) return true;
  if (["0", "false", "off", "no"].includes(normalized)) return false;
  return undefined;
}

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
  const stored = storedBlock(env), forced = envSwitch(env["TALOS_NOTIFICATIONS"]);
  return {
    enabled: forced ?? (typeof stored["enabled"] === "boolean" ? stored["enabled"] : DEFAULT_NOTIFICATION_SETTINGS.enabled),
    sound: typeof stored["sound"] === "boolean" ? stored["sound"] : DEFAULT_NOTIFICATION_SETTINGS.sound,
    style: stored["style"] === "system" ? "system" : DEFAULT_NOTIFICATION_SETTINGS.style,
    forcedByEnv: forced !== undefined,
  };
}

export function saveNotificationSettings(env: NodeJS.ProcessEnv, patch: { readonly enabled?: boolean; readonly sound?: boolean; readonly style?: NotificationStyle }): boolean {
  return saveGlobalSettings(env, { notifications: patch });
}
