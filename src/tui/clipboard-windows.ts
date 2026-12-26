import { spawn } from "node:child_process";
import { windowsChannelReady } from "../core/windows-channel.js";

export const WINDOWS_CLIPBOARD_SCRIPT = `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms,System.Drawing
$lastReadFailed = $false
for ($attempt = 0; $attempt -lt 16; $attempt++) {
  $image = $null
  $png = $null
  $stream = $null
  try {
    $data = [System.Windows.Forms.Clipboard]::GetDataObject()
    $bytes = $null
    if ($null -ne $data) {
      $hasImage = $data.GetDataPresent('PNG', $false) -or $data.GetDataPresent([System.Windows.Forms.DataFormats]::Bitmap, $true)
      if (-not $hasImage -and $data.GetDataPresent([System.Windows.Forms.DataFormats]::UnicodeText, $true)) { exit 20 }
      if ($data.GetDataPresent('PNG', $false)) {
        $png = $data.GetData('PNG', $false)
        if ($png -is [System.IO.MemoryStream]) { $bytes = $png.ToArray() }
        elseif ($png -is [byte[]]) { $bytes = $png }
      }
      if ($null -eq $bytes -or $bytes.Length -lt 8) {
        $image = $data.GetData([System.Windows.Forms.DataFormats]::Bitmap, $true)
        if ($image -is [System.Drawing.Image]) {
          $stream = New-Object System.IO.MemoryStream
          $image.Save($stream, [System.Drawing.Imaging.ImageFormat]::Png)
          $bytes = $stream.ToArray()
        }
      }
      if ($null -ne $bytes -and $bytes.Length -ge 8) {
        $stdout = [Console]::OpenStandardOutput()
        $stdout.Write($bytes, 0, $bytes.Length)
        $stdout.Flush()
        exit 0
      }
    }
    $lastReadFailed = $false
  } catch { $lastReadFailed = $true }
  finally {
    if ($image -is [System.IDisposable]) { $image.Dispose() }
    if ($png -is [System.IDisposable]) { $png.Dispose() }
    if ($null -ne $stream) { $stream.Dispose() }
  }
  if ($attempt -lt 15) { Start-Sleep -Milliseconds 120 }
}
if ($lastReadFailed) { exit 21 }
exit 20
`;

export interface ClipboardHelperResult {
  readonly status: number | null;
  readonly bytes: Buffer;
  readonly failure?: "timeout" | "unavailable" | "too-large";
}

export async function runClipboardImageHelper(
  command: string, args: readonly string[], timeout: number,
): Promise<ClipboardHelperResult> {
  if (command === "powershell.exe") await windowsChannelReady();
  return new Promise(resolve => {
    const child = spawn(command, [...args], { windowsHide: true, shell: false, stdio: ["ignore", "pipe", "ignore"] });
    const chunks: Buffer[] = [];
    let size = 0;
    let settled = false;
    const finish = (status: number | null, failure?: ClipboardHelperResult["failure"]): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ status, bytes: failure ? Buffer.alloc(0) : Buffer.concat(chunks), ...(failure ? { failure } : {}) });
    };
    const timer = setTimeout(() => { child.kill(); finish(null, "timeout"); }, Math.max(1, timeout));
    child.stdout.on("data", (chunk: Buffer) => {
      if (settled) return;
      size += chunk.length;
      if (size > 64 * 1024 * 1024) { child.kill(); finish(null, "too-large"); }
      else chunks.push(chunk);
    });
    child.stdout.on("error", () => { child.kill(); finish(null, "unavailable"); });
    child.once("error", () => finish(null, "unavailable"));
    child.once("close", status => finish(status));
  });
}

export function captureWindowsClipboard(timeout: number): Promise<ClipboardHelperResult> {
  return runClipboardImageHelper("powershell.exe", ["-NoProfile", "-NonInteractive", "-STA", "-EncodedCommand",
    Buffer.from(WINDOWS_CLIPBOARD_SCRIPT, "utf16le").toString("base64")], timeout);
}
