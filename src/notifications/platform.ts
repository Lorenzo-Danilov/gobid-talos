import { join } from "node:path";
import { isWsl, wslPowerShellPath, WSL_POWERSHELL_LAUNCHER } from "../tools/computer-wsl.js";
import { WINDOWS_NOTIFICATION_SCRIPT, windowsPopupInput } from "./windows-popup.js";
import { onPath } from "../plugins/mod-session-extra.js";

export type NotificationPlatform = "windows" | "wsl" | "macos" | "linux" | "unsupported";

export interface DesktopNotice {
  readonly title: string;
  readonly body: string;
  readonly subtitle?: string;
  readonly folder?: string;
  readonly sound: boolean;
  readonly style?: NotificationStyle;
  readonly theme?: string;
}

export type NotificationStyle = "talos" | "system";

export interface NotificationSpawn {
  readonly command: string;
  readonly args: readonly string[];
  readonly input?: string;
  readonly backend: "windows-popup" | "windows-toast" | "macos-osascript" | "linux-notify-send";
}

export interface PlatformProbe {
  readonly platform?: NodeJS.Platform;
  readonly env?: NodeJS.ProcessEnv;
  readonly hasCommand?: (command: string, env: NodeJS.ProcessEnv) => boolean;
  readonly windowsPowerShell?: (env: NodeJS.ProcessEnv) => string | undefined;
}

export function notificationPlatform(probe: PlatformProbe = {}): NotificationPlatform {
  const platform = probe.platform ?? process.platform, env = probe.env ?? process.env;
  if (platform === "win32") return "windows";
  if (platform === "darwin") return "macos";
  if (platform === "linux" && isWsl(env, platform)) return "wsl";
  if (platform === "linux" || platform === "freebsd" || platform === "openbsd") return "linux";
  return "unsupported";
}

function windowsSpawn(executable: string, notice: DesktopNotice): NotificationSpawn {
  const launcher = Buffer.from(WSL_POWERSHELL_LAUNCHER, "utf16le").toString("base64");
  const style = notice.style ?? "talos";
  return { command: executable, backend: style === "talos" ? "windows-popup" : "windows-toast",
    args: ["-NoProfile", "-NonInteractive", "-STA", "-ExecutionPolicy", "Bypass", "-WindowStyle", "Hidden", "-EncodedCommand", launcher],
    input: JSON.stringify({ script: WINDOWS_NOTIFICATION_SCRIPT, input: JSON.stringify(windowsPopupInput({ ...notice, style })) }) };
}

function nativeWindowsPowerShell(env: NodeJS.ProcessEnv): string {
  const root = env["SystemRoot"] ?? env["SYSTEMROOT"] ?? env["windir"];
  return root ? join(root, "System32", "WindowsPowerShell", "v1.0", "powershell.exe") : "powershell.exe";
}

const MAC_SCRIPT = [
  "on run argv",
  "set theTitle to item 1 of argv",
  "set theBody to item 2 of argv",
  "set theSubtitle to item 3 of argv",
  "if item 4 of argv is \"1\" then",
  "display notification theBody with title theTitle subtitle theSubtitle sound name \"Glass\"",
  "else",
  "display notification theBody with title theTitle subtitle theSubtitle",
  "end if",
  "end run",
];

function linuxSpawn(notice: DesktopNotice): NotificationSpawn {
  const body = notice.subtitle ? `${notice.body}\n${notice.subtitle}` : notice.body;
  return { command: "notify-send", backend: "linux-notify-send",
    args: ["--app-name=Talos", "--icon=dialog-information", ...(notice.sound ? ["--hint=string:sound-name:message-new-instant"] : []), "--", notice.title, body] };
}

export function notificationSpawn(notice: DesktopNotice, probe: PlatformProbe = {}): NotificationSpawn | undefined {
  const env = probe.env ?? process.env, hasCommand = probe.hasCommand ?? onPath;
  const platform = notificationPlatform(probe);
  if (platform === "windows") return windowsSpawn(nativeWindowsPowerShell(env), notice);
  if (platform === "macos") return { command: "osascript", backend: "macos-osascript",
    args: [...MAC_SCRIPT.flatMap(line => ["-e", line]), notice.title, notice.body, notice.subtitle ?? "", notice.sound ? "1" : "0"] };
  if (platform === "wsl") {
    const executable = (probe.windowsPowerShell ?? wslPowerShellPath)(env);
    if (executable) return windowsSpawn(executable, notice);
    return hasCommand("notify-send", env) ? linuxSpawn(notice) : undefined;
  }
  if (platform === "linux") return hasCommand("notify-send", env) ? linuxSpawn(notice) : undefined;
  return undefined;
}

export function notificationRequirement(platform: NotificationPlatform): string {
  if (platform === "linux") return "notify-send (libnotify)";
  if (platform === "wsl") return "powershell.exe (WSL interop)";
  if (platform === "windows") return "Windows PowerShell";
  if (platform === "macos") return "osascript";
  return "";
}
