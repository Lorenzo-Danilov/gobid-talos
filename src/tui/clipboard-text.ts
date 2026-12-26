import { runClipboardImageHelper } from "./clipboard-windows.js";
import { spawn } from "node:child_process";
import { windowsChannelReady } from "../core/windows-channel.js";
import { clipboardIsRemote, copyThroughTerminal, type ClipboardTerminal } from "./terminal-clipboard.js";
import type { Message } from "../core/types.js";

export interface ClipboardCommand {
  readonly command: string;
  readonly args: readonly string[];
}

export function clipboardCommands(platform: NodeJS.Platform, env: NodeJS.ProcessEnv): readonly ClipboardCommand[] {
  if (platform === "linux" && (env.WSL_DISTRO_NAME || env.WSL_INTEROP)) return clipboardCommands("win32", env);
  if (platform === "win32") return [{ command: "powershell.exe", args: ["-NoProfile", "-NonInteractive", "-STA", "-Command",
    "[Console]::InputEncoding = [System.Text.Encoding]::UTF8; $text = [Console]::In.ReadToEnd(); Set-Clipboard -Value $text -ErrorAction Stop"] }];
  if (platform === "darwin") return [{ command: "pbcopy", args: [] }];
  if (platform === "linux") return [
    ...(env.WAYLAND_DISPLAY ? [{ command: "wl-copy", args: [] }] : []),
    ...(env.DISPLAY ? [{ command: "xclip", args: ["-selection", "clipboard"] }, { command: "xsel", args: ["--clipboard", "--input"] }] : []),
  ];
  return [];
}

export function lastAssistantText(messages: readonly Message[]): string | null {
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i]!;
    if (message.role !== "assistant") continue;
    const text = message.content.flatMap((part) => part.type === "text" ? [part.text] : []).join("\n");
    if (text.trim()) return text;
  }
  return null;
}

export async function runClipboardCommand(spec: ClipboardCommand, text: string): Promise<boolean> {
  if (spec.command === "powershell.exe") await windowsChannelReady();
  return new Promise((resolve) => {
    const child = spawn(spec.command, [...spec.args], { stdio: ["pipe", "ignore", "ignore"], windowsHide: true, shell: false });
    let settled = false;
    const finish = (ok: boolean): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(ok);
    };
    const timer = setTimeout(() => { child.kill(); finish(false); }, 2000);
    child.once("error", () => finish(false));
    child.once("close", (code) => finish(code === 0));
    child.stdin.on("error", () => { child.kill(); finish(false); });
    child.stdin.end(text, "utf8");
  });
}

export async function copyText(
  text: string,
  run = runClipboardCommand,
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
  terminal: ClipboardTerminal = process.stdout,
): Promise<boolean> {
  const commands = clipboardCommands(platform, env), remote = clipboardIsRemote(env);
  const sent = (remote || !commands.length) && copyThroughTerminal(text, env, terminal);
  if (sent) return true;
  for (const command of commands) {
    if (await run(command, text)) return true;
  }
  return false;
}

function primaryBackends(platform: NodeJS.Platform, env: NodeJS.ProcessEnv): { readonly copy: readonly ClipboardCommand[]; readonly read: readonly ClipboardCommand[] } {
  if (platform !== "linux" || env.WSL_DISTRO_NAME || env.WSL_INTEROP) return { copy: [], read: [] };
  const wayland = Boolean(env.WAYLAND_DISPLAY), x11 = Boolean(env.DISPLAY);
  return {
    copy: [...(wayland ? [{ command: "wl-copy", args: ["--primary"] }] : []),
      ...(x11 ? [{ command: "xclip", args: ["-selection", "primary"] }, { command: "xsel", args: ["--primary", "--input"] }] : [])],
    read: [...(wayland ? [{ command: "wl-paste", args: ["--primary", "--no-newline", "--type", "text"] }] : []),
      ...(x11 ? [{ command: "xclip", args: ["-selection", "primary", "-o"] }, { command: "xsel", args: ["--primary", "--output"] }] : [])],
  };
}

export function primaryAvailable(platform: NodeJS.Platform = process.platform, env: NodeJS.ProcessEnv = process.env): boolean {
  return primaryBackends(platform, env).read.length > 0;
}

export async function copyPrimary(text: string, run = runClipboardCommand, platform: NodeJS.Platform = process.platform, env: NodeJS.ProcessEnv = process.env): Promise<boolean> {
  for (const command of primaryBackends(platform, env).copy) if (await run(command, text)) return true;
  return false;
}

export async function readPrimaryText(run = runClipboardImageHelper, platform: NodeJS.Platform = process.platform, env: NodeJS.ProcessEnv = process.env): Promise<string | null> {
  for (const command of primaryBackends(platform, env).read) {
    const result = await run(command.command, command.args, 3000);
    if (result.status === 0 && !result.failure) return result.bytes.toString("utf8");
  }
  return null;
}

export async function readClipboardText(platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env): Promise<string | null> {
  const windows = platform === "win32" || platform === "linux" && !!(env.WSL_DISTRO_NAME || env.WSL_INTEROP);
  const commands: ClipboardCommand[] = windows ? [{ command: "powershell.exe", args: ["-NoProfile", "-NonInteractive", "-STA", "-Command",
    "[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false); [Console]::Write((Get-Clipboard -Raw -ErrorAction Stop))"] }]
    : platform === "darwin" ? [{ command: "pbpaste", args: [] }]
    : [...(env.WAYLAND_DISPLAY ? [{ command: "wl-paste", args: ["--no-newline", "--type", "text"] }] : []),
      ...(env.DISPLAY ? [{ command: "xclip", args: ["-selection", "clipboard", "-o"] }, { command: "xsel", args: ["--clipboard", "--output"] }] : [])];
  for (const command of commands) {
    const result = await runClipboardImageHelper(command.command, command.args, 3000);
    if (result.status === 0 && !result.failure) return result.bytes.toString("utf8");
  }
  return null;
}
