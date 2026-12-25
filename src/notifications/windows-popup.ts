import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { isRecord } from "../core/values.js";
import { WINDOWS_POPUP_SOURCE } from "./windows-popup-source.js";
import { globalConfigPath } from "../core/global-config-file.js";

export const POPUP_THEMES: Readonly<Record<string, string>> = {
  "gobidgroup-dark": "scena=keep;inchiostro=#131412;banda=#131412;titolo=#d8ff2f;testo=#e9ece2;tenue=#969e8c;bordo=#131412",
  "gobidgroup-lime": "scena=keep;inchiostro=#131412;banda=#171d18;titolo=#d8ff2f;testo=#e8ebef;tenue=#a5afbb;bordo=#2c3828",
  "gobidgroup-light": "scena=keep;inchiostro=#131412;banda=#f5f4ee;titolo=#4d641b;testo=#1c2024;tenue=#505b65;bordo=#9aa1a8",
  "gobidgroup-white": "scena=keep;inchiostro=#131412;banda=#ffffff;titolo=#4d641b;testo=#111417;tenue=#505b65;bordo=#c4c9cf",
  "gobidgroup-acqua": "scena=#79d4d2;inchiostro=#111f24;banda=#111f24;titolo=#79d4d2;testo=#e8ebef;tenue=#a5afbb;bordo=#233e47",
  "gobidgroup-dark-blue": "scena=#a6c6ff;inchiostro=#111a2a;banda=#111a2a;titolo=#a6c6ff;testo=#e8ebef;tenue=#a5afbb;bordo=#243a55",
  "gobidgroup-amethyst": "scena=#c7b0ed;inchiostro=#1c1928;banda=#1c1928;titolo=#c7b0ed;testo=#e8ebef;tenue=#a5afbb;bordo=#382f49",
  "gobidgroup-copper": "scena=#dfb28e;inchiostro=#211b19;banda=#211b19;titolo=#dfb28e;testo=#e8ebef;tenue=#a5afbb;bordo=#413128",
  "gobidgroup-rose": "scena=#e0b1c7;inchiostro=#221b22;banda=#221b22;titolo=#e0b1c7;testo=#e8ebef;tenue=#a5afbb;bordo=#423142",
};

const LIGHT_THEME = "gobidgroup-white", DARK_THEME = "gobidgroup-dark";

export interface PopupThemeSpec {
  readonly theme: string;
  readonly light: string;
  readonly dark: string;
}

export function popupTheme(name: string | undefined): PopupThemeSpec {
  const light = POPUP_THEMES[LIGHT_THEME]!, dark = POPUP_THEMES[DARK_THEME]!;
  if (!name || name === "auto") return { theme: "auto", light, dark };
  return { theme: POPUP_THEMES[name] ?? dark, light, dark };
}

export function configuredThemeName(env: NodeJS.ProcessEnv): string | undefined {
  const path = globalConfigPath(env);
  if (!path) return undefined;
  try {
    const parsed: unknown = JSON.parse(readFileSync(path, "utf8").replace(/^\uFEFF/, ""));
    const ui = isRecord(parsed) && isRecord(parsed["ui"]) ? parsed["ui"] : {};
    return typeof ui["theme"] === "string" && ui["theme"] ? ui["theme"] : undefined;
  } catch {
    return undefined;
  }
}

export const POPUP_SOURCE_HASH = createHash("sha256").update(WINDOWS_POPUP_SOURCE).digest("hex").slice(0, 16);
export const POPUP_SECONDS = 8;

export interface WindowsPopupInput {
  readonly title: string;
  readonly body: string;
  readonly subtitle: string;
  readonly folder: string;
  readonly sound: boolean;
  readonly style: "talos" | "system";
  readonly seconds: number;
  readonly theme: PopupThemeSpec;
  readonly hash: string;
  readonly source: string;
}

export const WINDOWS_NOTIFICATION_SCRIPT = [
  "$ErrorActionPreference = 'Stop'",
  "$n = [Console]::In.ReadToEnd() | ConvertFrom-Json",
  "$shown = $false",
  "if ($n.style -eq 'talos') {",
  "  try {",
  "    if (-not ('TalosNotifica.Riquadro' -as [type])) {",
  "      $dir = Join-Path $env:LOCALAPPDATA 'Talos\\notifications'",
  "      New-Item -ItemType Directory -Force -Path $dir | Out-Null",
  "      $dll = Join-Path $dir ('riquadro-' + [string]$n.hash + '.dll')",
  "      $refs = @('System.Windows.Forms', 'System.Drawing', 'UIAutomationClient', 'UIAutomationTypes', 'WindowsBase')",
  "      $mx = New-Object Threading.Mutex($false, 'Local\\TalosNotificaCompila')",
  "      try {",
  "        try { [void]$mx.WaitOne(20000) } catch [Threading.AbandonedMutexException] { }",
  "        if (-not (Test-Path $dll)) { Add-Type -TypeDefinition ([string]$n.source) -ReferencedAssemblies $refs -OutputAssembly $dll -OutputType Library }",
  "      } finally { try { $mx.ReleaseMutex() } catch { } }",
  "      Add-Type -Path $dll",
  "    }",
  "    $slot = 0",
  "    for ($i = 0; $i -lt 4; $i++) {",
  "      $m = New-Object Threading.Mutex($false, ('Local\\TalosNotificaPosto' + $i))",
  "      $free = $false",
  "      try { $free = $m.WaitOne(0) } catch [Threading.AbandonedMutexException] { $free = $true }",
  "      if ($free) { $slot = $i; $held = $m; break }",
  "      $m.Dispose()",
  "    }",
  "    $hwnd = [int64]0",
  "    try {",
  "      $parents = @{}",
  "      Get-CimInstance Win32_Process | ForEach-Object { $parents[[int]$_.ProcessId] = [int]$_.ParentProcessId }",
  "      $p = $parents[[int]$PID]",
  "      for ($i = 0; $i -lt 12 -and $p -gt 0; $i++) {",
  "        $g = Get-Process -Id $p -ErrorAction SilentlyContinue",
  "        if ($g -and $g.MainWindowHandle -ne [IntPtr]::Zero) { $hwnd = $g.MainWindowHandle.ToInt64(); break }",
  "        if (-not $parents.ContainsKey($p)) { break }",
  "        $p = $parents[$p]",
  "      }",
  "    } catch { }",
  "    $spec = [string]$n.theme.theme",
  "    if ($spec -eq 'auto') {",
  "      $light = 1",
  "      try { $light = (Get-ItemProperty 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize').AppsUseLightTheme } catch { }",
  "      $spec = if ($light -eq 0) { [string]$n.theme.dark } else { [string]$n.theme.light }",
  "    }",
  "    $wav = ''",
  "    if ($n.sound) { $wav = Join-Path $env:WINDIR 'Media\\Windows Notify Calendar.wav' }",
  "    [TalosNotifica.Riquadro]::Animazioni('destra', 'destra')",
  "    $shown = $true",
  "    [TalosNotifica.Riquadro]::Mostra([string]$n.title, [string]$n.folder, '', [string]$n.body, [int]$n.seconds, $wav, $slot, $hwnd, '', $spec)",
  "  } catch { if ($shown) { exit 0 } }",
  "}",
  "if ($shown) { exit 0 }",
  "try {",
  "  [void][Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime]",
  "  [void][Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime]",
  "  $esc = { param($t) [Security.SecurityElement]::Escape([string]$t) }",
  "  $audio = if ($n.sound) { '<audio src=\"ms-winsoundevent:Notification.Default\"/>' } else { '<audio silent=\"true\"/>' }",
  "  $extra = if ($n.subtitle) { '<text placement=\"attribution\">' + (& $esc $n.subtitle) + '</text>' } else { '' }",
  "  $xml = '<toast><visual><binding template=\"ToastGeneric\"><text>' + (& $esc $n.title) + '</text><text>' + (& $esc $n.body) + '</text>' + $extra + '</binding></visual>' + $audio + '</toast>'",
  "  $doc = New-Object Windows.Data.Xml.Dom.XmlDocument",
  "  $doc.LoadXml($xml)",
  "  [Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier('{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\\WindowsPowerShell\\v1.0\\powershell.exe').Show((New-Object Windows.UI.Notifications.ToastNotification $doc))",
  "} catch {",
  "  Add-Type -AssemblyName System.Windows.Forms, System.Drawing",
  "  $icon = New-Object System.Windows.Forms.NotifyIcon",
  "  $icon.Icon = [System.Drawing.SystemIcons]::Information",
  "  $icon.Visible = $true",
  "  $icon.ShowBalloonTip(8000, [string]$n.title, [string]$n.body, [System.Windows.Forms.ToolTipIcon]::Info)",
  "  Start-Sleep -Seconds 9",
  "  $icon.Dispose()",
  "}",
].join("\n");

export function windowsPopupInput(notice: { readonly title: string; readonly body: string; readonly subtitle?: string; readonly folder?: string; readonly sound: boolean;
  readonly style?: "talos" | "system"; readonly theme?: string }): WindowsPopupInput {
  return {
    title: notice.title, body: notice.body, subtitle: notice.subtitle ?? "", folder: notice.folder ?? "", sound: notice.sound,
    style: notice.style ?? "talos", seconds: POPUP_SECONDS, theme: popupTheme(notice.theme), hash: POPUP_SOURCE_HASH, source: WINDOWS_POPUP_SOURCE,
  };
}
