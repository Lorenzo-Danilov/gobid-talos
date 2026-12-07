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
    return { ok: false, reason: "empty", detail: "nessuna immagine nella clipboard" };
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
    return { ok: false, reason: "empty", detail: "nessuna immagine nella clipboard" };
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
    return { ok: false, reason: "unsupported", detail: `serve ${need} per leggere l'immagine dalla clipboard` };
  }
  return { ok: false, reason: "empty", detail: "nessuna immagine nella clipboard" };
}

async function captureWindows(deadline: number): Promise<ClipboardImageResult> {
  const res = await captureWindowsClipboard(deadline - Date.now());
  const mime = sniffMime(res.bytes);
  if (res.status === 0 && mime) return { ok: true, bytes: res.bytes, mime };
  if (res.failure === "timeout") return { ok: false, reason: "timeout", detail: "lettura degli appunti scaduta; riprova con Alt+V" };
  if (res.status === 20) return { ok: false, reason: "empty", detail: "nessuna immagine nella clipboard" };
  if (res.status === 21) return { ok: false, reason: "busy", detail: "appunti ancora occupati dopo i tentativi automatici; riprova con Alt+V" };
  return { ok: false, reason: "unsupported", detail: res.failure === "too-large"
    ? "immagine negli appunti troppo grande (massimo 64 MB)" : "impossibile leggere l'immagine dagli appunti con PowerShell" };
}

export async function readClipboardImage(): Promise<ClipboardImageResult> {
  const windowsClipboard = process.platform === "win32" || (process.platform === "linux" && Boolean(process.env.WSL_DISTRO_NAME || process.env.WSL_INTEROP));
  const timeout = windowsClipboard ? 8_000 : CLIPBOARD_TIMEOUT_MS;
  const deadline = Date.now() + timeout;
  try {
    const result = windowsClipboard ? await captureWindows(deadline) : process.platform === "darwin" ? captureMac(deadline)
      : process.platform === "linux" ? captureLinux(deadline)
      : process.platform === "win32" ? await captureWindows(deadline)
      : { ok: false as const, reason: "unsupported" as const, detail: `piattaforma ${process.platform} non supportata` };
    if (!result.ok && Date.now() >= deadline) {
      return { ok: false, reason: "timeout", detail: `lettura clipboard interrotta dopo ${timeout} ms; riprova con Alt+V` };
    }
    return result;
  } catch (error) {
    return { ok: false, reason: "unsupported", detail: `clipboard non disponibile: ${(error as Error).message}` };
  }
}
