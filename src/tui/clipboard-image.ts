import { tr } from "./i18n.js";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { captureWindowsClipboard } from "./clipboard-windows.js";


export type ClipboardImageResult =
  | { ok: true; bytes: Buffer; mime: string }
  | { ok: false; reason: "empty" | "unsupported" | "busy" | "timeout"; detail: string };

const CLIPBOARD_TIMEOUT_MS = 3_000;
function helperOptions(deadline: number) {
  return { timeout: Math.max(1, deadline - Date.now()), windowsHide: true, maxBuffer: 64 * 1024 * 1024 };
}

function runCapture(cmd: string, args: readonly string[], deadline: number): Buffer | null {
  if (Date.now() >= deadline) return null;
  try {
    const res = spawnSync(cmd, args, helperOptions(deadline));
    if (res.error || res.status !== 0) return null;
    const out = res.stdout;
    if (!out || out.length === 0) return null;
    return Buffer.isBuffer(out) ? out : Buffer.from(out);
  } catch {
    return null;
  }
}

function hasCommand(cmd: string, deadline: number): boolean {
  if (Date.now() >= deadline) return false;
  try {
    const res = process.platform === "win32"
      ? spawnSync("where.exe", [cmd], helperOptions(deadline))
      : spawnSync("/bin/sh", ["-c", 'command -v "$1"', "talos-clipboard", cmd], helperOptions(deadline));
    return res.status === 0;
  } catch {
    return false;
  }
}

function sniffMime(bytes: Buffer): string | null {
  if (bytes.length < 4) return null;
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return "image/png";
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38) return "image/gif";
  if (bytes[0] === 0x42 && bytes[1] === 0x4d) return "image/bmp";
  if (bytes.length >= 12 && bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP")
    return "image/webp";
  return null;
}

function captureMac(deadline: number): ClipboardImageResult {
  if (hasCommand("pngpaste", deadline)) {
    const bytes = runCapture("pngpaste", ["-"], deadline);
    const mime = bytes && sniffMime(bytes);
    if (bytes && mime) return { ok: true, bytes, mime };
    return { ok: false, reason: "empty", detail: tr("Non c'è nessuna immagine negli appunti", "There is no image in the clipboard") };
  }
  const dir = mkdtempSync(join(tmpdir(), "gobidgroup-clip-"));
  const file = join(dir, "clip.png");
  const script = `set theFile to (POSIX file "${file}")\n` +
    `try\n  set pngData to the clipboard as «class PNGf»\n  set fh to open for access theFile with write permission\n  write pngData to fh\n  close access fh\non error\n  try\n    close access theFile\n  end try\n  return "no-image"\nend try\nreturn "ok"`;
  try {
    const res = spawnSync("osascript", ["-e", script], { ...helperOptions(deadline), encoding: "utf8" });
    const ok = res.status === 0 && (res.stdout ?? "").trim() === "ok" && existsSync(file);
    if (ok) {
      const bytes = readFileSync(file);
      const mime = sniffMime(bytes);
      if (mime) return { ok: true, bytes, mime };
    }
    return { ok: false, reason: "empty", detail: tr("Non c'è nessuna immagine negli appunti", "There is no image in the clipboard") };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function captureLinux(deadline: number): ClipboardImageResult {
  const wayland = Boolean(process.env["WAYLAND_DISPLAY"]);
  const order: Array<"wl" | "x"> = wayland ? ["wl", "x"] : ["x", "wl"];
  let sawHelper = false;
  for (const kind of order) {
    if (kind === "wl") {
      if (!hasCommand("wl-paste", deadline)) continue;
      sawHelper = true;
      const bytes = runCapture("wl-paste", ["-t", "image/png"], deadline) ?? runCapture("wl-paste", ["-n"], deadline);
      const mime = bytes && sniffMime(bytes);
      if (bytes && mime) return { ok: true, bytes, mime };
    } else {
      if (!hasCommand("xclip", deadline)) continue;
      sawHelper = true;
      const bytes = runCapture("xclip", ["-selection", "clipboard", "-t", "image/png", "-o"], deadline);
      const mime = bytes && sniffMime(bytes);
      if (bytes && mime) return { ok: true, bytes, mime };
    }
  }
  if (!sawHelper) {
    const need = wayland ? "wl-clipboard (wl-paste)" : "xclip";
    return { ok: false, reason: "unsupported", detail: tr("Per incollare immagini installa {p0}", "Install {p0} to paste images", { p0: need }) };
  }
  return { ok: false, reason: "empty", detail: tr("Non c'è nessuna immagine negli appunti", "There is no image in the clipboard") };
}

async function captureWindows(deadline: number): Promise<ClipboardImageResult> {
  const res = await captureWindowsClipboard(deadline - Date.now());
  const mime = sniffMime(res.bytes);
  if (res.status === 0 && mime) return { ok: true, bytes: res.bytes, mime };
  if (res.failure === "timeout") return { ok: false, reason: "timeout", detail: tr("Gli appunti non hanno risposto: riprova con Alt+V", "The clipboard did not respond: try again with Alt+V") };
  if (res.status === 20) return { ok: false, reason: "empty", detail: tr("Non c'è nessuna immagine negli appunti", "There is no image in the clipboard") };
  if (res.status === 21) return { ok: false, reason: "busy", detail: tr("Gli appunti sono usati da un altro programma: riprova con Alt+V", "Another program is using the clipboard: try again with Alt+V") };
  return { ok: false, reason: "unsupported", detail: res.failure === "too-large"
    ? tr("Immagine troppo grande: il massimo è 64 MB", "Image too large: the maximum is 64 MB") : tr("Windows non ha fornito l'immagine degli appunti: riprova con Alt+V", "Windows did not provide the clipboard image: try again with Alt+V") };
}

export async function readClipboardImage(): Promise<ClipboardImageResult> {
  const windowsClipboard = process.platform === "win32" || (process.platform === "linux" && Boolean(process.env.WSL_DISTRO_NAME || process.env.WSL_INTEROP));
  const timeout = windowsClipboard ? 8_000 : CLIPBOARD_TIMEOUT_MS;
  const deadline = Date.now() + timeout;
  try {
    const result = windowsClipboard ? await captureWindows(deadline) : process.platform === "darwin" ? captureMac(deadline)
      : process.platform === "linux" ? captureLinux(deadline)
      : process.platform === "win32" ? await captureWindows(deadline)
      : { ok: false as const, reason: "unsupported" as const, detail: tr("Qui non si possono incollare immagini ({p0})", "Images cannot be pasted here ({p0})", { p0: process.platform }) };
    if (!result.ok && Date.now() >= deadline) {
      return { ok: false, reason: "timeout", detail: tr("Gli appunti non hanno risposto in tempo ({p0} ms): riprova con Alt+V", "The clipboard did not respond in time ({p0} ms): try again with Alt+V", { p0: timeout }) };
    }
    return result;
  } catch (error) {
    return { ok: false, reason: "unsupported", detail: tr("Appunti non disponibili: {p0}", "Clipboard not available: {p0}", { p0: (error as Error).message }) };
  }
}
