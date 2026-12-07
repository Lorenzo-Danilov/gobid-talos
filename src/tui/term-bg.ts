import { stdin, stdout } from "node:process";
import type { ThemeMode } from "./theme.js";


export function backgroundModeFromRgb(r: string, g: string, b: string): ThemeMode {
  const norm = (h: string): number => parseInt(h.slice(0, 2).padEnd(2, h.slice(0, 1) || "0"), 16) / 255;
  const lum = 0.2126 * norm(r) + 0.7152 * norm(g) + 0.0722 * norm(b);
  return lum > 0.5 ? "light" : "dark";
}

export function parseOsc11(response: string): ThemeMode | null {
  const m = /\x1b\]11;rgb:([0-9a-fA-F]+)\/([0-9a-fA-F]+)\/([0-9a-fA-F]+)/.exec(response);
  if (!m) return null;
  return backgroundModeFromRgb(m[1] ?? "0", m[2] ?? "0", m[3] ?? "0");
}

export function queryBackgroundMode(timeoutMs = 200): Promise<ThemeMode | null> {
  if (!stdout.isTTY || !stdin.isTTY || typeof stdin.setRawMode !== "function") {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    const wasRaw = stdin.isRaw;
    const wasPaused = stdin.isPaused();
    let buf = "";
    let done = false;

    const cleanup = (): void => {
      clearTimeout(timer);
      stdin.off("data", onData);
      try {
        stdin.setRawMode(Boolean(wasRaw));
      } catch {
      }
      if (wasPaused) stdin.pause();
    };
    const finish = (mode: ThemeMode | null): void => {
      if (done) return;
      done = true;
      cleanup();
      resolve(mode);
    };
    const onData = (chunk: Buffer): void => {
      buf += chunk.toString("latin1");
      const mode = parseOsc11(buf);
      if (mode) finish(mode);
    };

    const timer = setTimeout(() => finish(null), timeoutMs);
    try {
      stdin.setRawMode(true);
    } catch {
    }
    stdin.resume();
    stdin.on("data", onData);
    stdout.write("\x1b]11;?\x07");
  });
}
