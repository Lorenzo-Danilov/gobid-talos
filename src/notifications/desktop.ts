import { spawn } from "node:child_process";
import { basename } from "node:path";
import type { Extension } from "../extensions/types.js";
import { clipEnd, sanitizedLine } from "../core/text.js";
import { notificationPlatform, notificationSpawn, type DesktopNotice, type NotificationSpawn, type PlatformProbe } from "./platform.js";
import { readNotificationSettings } from "./settings.js";
import { configuredThemeName } from "./windows-popup.js";

export interface SpawnedNotification {
  on(event: "error", listener: (error: Error) => void): unknown;
  unref(): void;
}

export type NotificationSpawner = (command: string, args: readonly string[], input?: string) => SpawnedNotification;

export type SendOutcome =
  | { readonly sent: true; readonly backend: NotificationSpawn["backend"] }
  | { readonly sent: false; readonly reason: "disabled" | "unsupported" | "throttled" | "failed"; readonly detail?: string };

export interface DesktopNotifierOptions {
  readonly env: NodeJS.ProcessEnv;
  readonly probe?: PlatformProbe;
  readonly spawner?: NotificationSpawner;
  readonly now?: () => number;
}

export const NOTIFICATION_BURST = 4;
export const NOTIFICATION_WINDOW_MS = 10_000;
const BODY_LIMIT = 180;

const defaultSpawner: NotificationSpawner = (command, args, input) => {
  const child = spawn(command, [...args], { detached: true, stdio: [input === undefined ? "ignore" : "pipe", "ignore", "ignore"], windowsHide: true });
  if (input !== undefined && child.stdin) {
    child.stdin.on("error", () => {});
    child.stdin.end(input, "utf8");
  }
  return child;
};

export function noticeText(value: unknown): string {
  const text = typeof value === "string" ? value : "";
  return clipEnd(sanitizedLine(text.replace(/[*_`#>]+/g, " ")), BODY_LIMIT);
}

export class DesktopNotifier {
  private recent: readonly number[] = [];
  private readonly spawner: NotificationSpawner;
  private readonly now: () => number;

  constructor(private readonly options: DesktopNotifierOptions) {
    this.spawner = options.spawner ?? defaultSpawner;
    this.now = options.now ?? Date.now;
  }

  private get probe(): PlatformProbe {
    return { env: this.options.env, ...this.options.probe };
  }

  get platform(): ReturnType<typeof notificationPlatform> {
    return notificationPlatform(this.probe);
  }

  backend(): NotificationSpawn["backend"] | undefined {
    return notificationSpawn({ title: "", body: "", sound: false }, this.probe)?.backend;
  }

  send(notice: Omit<DesktopNotice, "sound" | "style" | "theme">, options: { readonly force?: boolean } = {}): SendOutcome {
    const settings = readNotificationSettings(this.options.env);
    if (!settings.enabled && !options.force) return { sent: false, reason: "disabled" };
    const spec = notificationSpawn({ ...notice, sound: settings.sound, style: settings.style, theme: configuredThemeName(this.options.env) }, this.probe);
    if (!spec) return { sent: false, reason: "unsupported" };
    const now = this.now(), recent = this.recent.filter(at => now - at < NOTIFICATION_WINDOW_MS);
    if (recent.length >= NOTIFICATION_BURST && !options.force) {
      this.recent = recent;
      return { sent: false, reason: "throttled" };
    }
    this.recent = [...recent, now];
    try {
      const child = this.spawner(spec.command, spec.args, spec.input);
      child.on("error", () => {});
      child.unref();
      return { sent: true, backend: spec.backend };
    } catch (error) {
      return { sent: false, reason: "failed", detail: error instanceof Error ? error.message : String(error) };
    }
  }
}

export interface NotificationLabels {
  readonly finished: () => string;
  readonly finishedBody: () => string;
  readonly permission: () => string;
  readonly question: () => string;
  readonly started: () => string;
  readonly startedBody: (folder: string) => string;
}

export interface NotificationBindingOptions {
  readonly notifier: DesktopNotifier;
  readonly labels: NotificationLabels;
  readonly cwd: () => string;
  readonly permMode: () => string;
}

export function desktopNotificationsExtension(options: NotificationBindingOptions): Extension {
  const { notifier, labels } = options;
  const subtitle = (): string => { const folder = basename(options.cwd()); return folder ? `Talos · ${folder}` : "Talos"; };
  const notify = (title: string, body: string): void => { notifier.send({ title, body, subtitle: subtitle(), folder: basename(options.cwd()) }); };
  return api => {
    api.on("session_start", event => {
      if (event.reason !== "startup" && event.reason !== "new") return;
      notify(labels.started(), labels.startedBody(basename(options.cwd())));
    });
    api.on("lifecycle", event => {
      const data = event.data;
      if (event.event === "Stop") {
        if (data["teammate_name"]) return;
        notify(labels.finished(), noticeText(data["last_assistant_message"]) || labels.finishedBody());
      } else if (event.event === "PermissionRequest") {
        if (options.permMode() === "bypassPermissions") return;
        const action = noticeText(data["action"]), detail = noticeText(data["detail"]);
        notify(labels.permission(), [action, detail].filter(Boolean).join(": "));
      }
    });
    api.on("tool_call", event => {
      if (event.toolName !== "ask_user") return;
      notify(labels.question(), noticeText(event.input["question"]));
    });
  };
}
