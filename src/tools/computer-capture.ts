import { spawn } from "node:child_process";

export const CAPTURE_SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName System.Windows.Forms
Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class TalosCapture {
  [StructLayout(LayoutKind.Sequential)] public struct Rect { public int Left, Top, Right, Bottom; }
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr window);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr window, out Rect rect);
}
'@
[void][TalosCapture]::SetProcessDPIAware()
$p = [Console]::In.ReadToEnd() | ConvertFrom-Json
$b = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
if ($p.display) {
  $screens = [System.Windows.Forms.Screen]::AllScreens
  $selected = $null
  for ($i = 0; $i -lt $screens.Length; $i++) {
    if ([string]$i -eq [string]$p.display -or $screens[$i].DeviceName -eq [string]$p.display) { $selected = $screens[$i]; break }
  }
  if ($null -eq $selected) { throw 'Unknown display: use zero-based index or device name' }
  $b = $selected.Bounds
}
if ($p.windowId) {
  $window = [IntPtr]::new([long]$p.windowId)
  if ([TalosCapture]::GetForegroundWindow() -ne $window -or [TalosCapture]::IsIconic($window)) { throw 'Attached window must be visible and in foreground' }
  $r = New-Object TalosCapture+Rect
  if (-not [TalosCapture]::GetWindowRect($window,[ref]$r)) { throw 'Window is no longer available' }
  $b = New-Object System.Drawing.Rectangle($r.Left,$r.Top,($r.Right-$r.Left),($r.Bottom-$r.Top))
}
if ($b.Width -lt 1 -or $b.Height -lt 1 -or ([long]$b.Width*$b.Height) -gt 32000000) { throw 'Invalid capture bounds' }
$bitmap = New-Object System.Drawing.Bitmap($b.Width,$b.Height)
$graphics = [System.Drawing.Graphics]::FromImage($bitmap)
$stream = New-Object System.IO.MemoryStream
$scaled = $null
try {
  $graphics.CopyFromScreen($b.Location,[System.Drawing.Point]::Empty,$b.Size)
  $scale = [Math]::Min(1,[Math]::Min(1600.0/$b.Width,1000.0/$b.Height))
  $w = [Math]::Max(1,[int]($b.Width*$scale)); $h = [Math]::Max(1,[int]($b.Height*$scale))
  $scaled = New-Object System.Drawing.Bitmap($bitmap,$w,$h)
  $scaled.Save($stream,[System.Drawing.Imaging.ImageFormat]::Png)
  @{data=[Convert]::ToBase64String($stream.ToArray());width=$w;height=$h;bounds=@{x=$b.X;y=$b.Y;width=$b.Width;height=$b.Height}} | ConvertTo-Json -Compress
} finally {
  if ($null -ne $scaled) { $scaled.Dispose() }
  $stream.Dispose(); $graphics.Dispose(); $bitmap.Dispose()
}
`;

export function captureComputerDesktop(input: Record<string, unknown>, signal?: AbortSignal): Promise<Record<string, unknown>> {
  if (process.platform !== "win32") return Promise.reject(new Error("Computer Use autonomo richiede Windows."));
  return new Promise((resolve, reject) => {
    const child = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-EncodedCommand",
      Buffer.from(CAPTURE_SCRIPT, "utf16le").toString("base64")], { windowsHide: true, signal });
    const chunks: Buffer[] = [];
    let bytes = 0;
    let error = "";
    const timer = setTimeout(() => { child.kill(); reject(new Error("Timeout cattura desktop")); }, 20000);
    child.stdout.on("data", (chunk: Buffer) => {
      bytes += chunk.length;
      if (bytes > 12 * 1024 * 1024) { child.kill(); reject(new Error("Screenshot troppo grande")); }
      else chunks.push(chunk);
    });
    child.stderr.on("data", (chunk: Buffer) => { error = (error + chunk.toString()).slice(-2000); });
    child.on("error", (err) => { clearTimeout(timer); reject(err); });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code !== 0) { reject(new Error(error || `Cattura terminata: ${code}`)); return; }
      try { resolve(JSON.parse(Buffer.concat(chunks).toString("utf8").trim()) as Record<string, unknown>); }
      catch { reject(new Error("Risposta cattura non valida")); }
    });
    child.stdin.on("error", () => {});
    child.stdin.end(JSON.stringify(input));
  });
}
