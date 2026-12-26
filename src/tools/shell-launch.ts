import { errorText } from "../core/values.js";
import { existsSync } from "node:fs";

function detectBashShell(): string | undefined {
  if (process.platform !== "win32") return undefined;
  const override = (process.env["TALOS_SHELL"] ?? "").trim();
  if (override) return override;
  const candidates = [
    "C:/Program Files/Git/bin/bash.exe",
    "C:/Program Files/Git/usr/bin/bash.exe",
    "C:/Program Files (x86)/Git/bin/bash.exe",
    `${process.env["LOCALAPPDATA"] ?? ""}/Programs/Git/bin/bash.exe`,
  ];
  for (const c of candidates) {
    if (c && existsSync(c)) return c;
  }
  return undefined;
}

export const BASH_SHELL = detectBashShell();

export function resolveShell(command: string, requested?: string): { shell: string; args: string[] } {
  const isWin = process.platform === "win32";
  if (requested === "powershell") return { shell: isWin ? "powershell.exe" : "pwsh", args: ["-NoProfile", "-NonInteractive", "-Command", command] };
  if (requested === "cmd" && isWin) return { shell: process.env["ComSpec"] || "cmd.exe", args: ["/d", "/s", "/c", command] };
  if (requested === "sh") return { shell: "sh", args: ["-c", command] };
  if (requested === "bash") return { shell: BASH_SHELL || "bash", args: ["-c", command] };
  if (BASH_SHELL) return { shell: BASH_SHELL, args: ["-c", command] };
  if (isWin) return { shell: process.env["ComSpec"] || "cmd.exe", args: ["/d", "/s", "/c", command] };
  return { shell: "/bin/sh", args: ["-c", command] };
}

export function mutatesGit(command: string): boolean {
  return /\bgit\s+(?:-[^\s]+\s+|--[^\s]+\s+)*(add|commit|push|pull|merge|rebase|reset|checkout|switch|restore|stash|clean|cherry-pick|revert|rm|mv|am|apply|tag|gc|prune)\b/i.test(command);
}

export function spawnFailure(error: unknown, shell: string): string {
  const code = (error as NodeJS.ErrnoException | undefined)?.code;
  const message = errorText(error);
  if (code === "ENOENT") return `errore: shell non trovata (${shell}). Scegline un'altra con il parametro shell.`;
  if (code === "EPERM" || code === "EACCES") {
    return `errore: il sistema ha bloccato l'avvio del comando (${message}). Non e' partito nulla. `
      + "E' una protezione del sistema, non un errore del comando: non cercare di aggirarla, "
      + "riscrivi il comando in modo semplice (per i server usa background=true invece di processi nascosti).";
  }
  return `errore esecuzione: ${message}`;
}
