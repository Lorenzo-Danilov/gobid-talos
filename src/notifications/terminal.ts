import { sanitizedLine } from "../core/text.js";
import type { DesktopNotice } from "./platform.js";

export type TerminalProtocol = "osc9" | "osc99" | "osc777";
export type NotificationMethod = "auto" | "desktop" | TerminalProtocol;
export const NOTIFICATION_METHODS: readonly NotificationMethod[] = ["auto", "desktop", "osc777", "osc9", "osc99"];

const ESC = "\x1b", ST = "\x1b\\";
const TITLE_LIMIT = 100, BODY_LIMIT = 240;

export function notificationMethod(value: unknown): NotificationMethod | undefined {
  const name = typeof value === "string" ? value.trim().toLowerCase() : "";
  return NOTIFICATION_METHODS.find(method => method === name);
}

export const terminalProtocol = (method: NotificationMethod): TerminalProtocol | undefined => method === "auto" || method === "desktop" ? undefined : method;

export function detectTerminalProtocol(env: NodeJS.ProcessEnv): TerminalProtocol | undefined {
  if (env["STY"] || env["TERM"] === "dumb") return undefined;
  const program = (env["TERM_PROGRAM"] ?? "").toLowerCase(), term = env["TERM"] ?? "";
  if (term === "xterm-kitty" || env["KITTY_WINDOW_ID"]) return "osc99";
  if (program === "ghostty" || term === "xterm-ghostty" || env["GHOSTTY_RESOURCES_DIR"]) return "osc777";
  if (program === "wezterm" || env["WEZTERM_PANE"]) return "osc777";
  if (/^foot(?:-|$)/.test(term)) return "osc777";
  if (program === "iterm.app" || env["LC_TERMINAL"] === "iTerm2" || program === "warpterminal") return "osc9";
  return undefined;
}

export const overSsh = (env: NodeJS.ProcessEnv): boolean => Boolean(env["SSH_CONNECTION"] || env["SSH_TTY"] || env["SSH_CLIENT"]);

function clean(value: string | undefined, limit: number): string {
  const characters = [...sanitizedLine(value ?? "")];
  return characters.length > limit ? characters.slice(0, limit - 1).join("").trimEnd() + "…" : characters.join("");
}

const base64 = (value: string): string => Buffer.from(value, "utf8").toString("base64");
const field = (value: string): string => value.replaceAll(";", ",");

export function throughTmux(sequence: string): string {
  return ESC + "Ptmux;" + sequence.replaceAll(ESC, ESC + ESC) + ST;
}

export function terminalNotification(protocol: TerminalProtocol, notice: DesktopNotice, id: string, env: NodeJS.ProcessEnv): string {
  const title = clean(notice.title, TITLE_LIMIT) || "Talos";
  const body = clean([notice.body, notice.subtitle].filter(Boolean).join(" · "), BODY_LIMIT);
  const key = `i=${id.replace(/[^A-Za-z0-9_-]/g, "") || "talos"}:e=1:f=${base64("Talos")}` + (notice.sound ? "" : `:s=${base64("silent")}`);
  const sequences = protocol === "osc99"
    ? body ? [`${ESC}]99;${key}:d=0:p=title;${base64(title)}${ST}`, `${ESC}]99;${key}:d=1:p=body;${base64(body)}${ST}`]
      : [`${ESC}]99;${key}:d=1:p=title;${base64(title)}${ST}`]
    : protocol === "osc777" ? [`${ESC}]777;notify;${field(title)};${field(body)}${ST}`]
      : [`${ESC}]9;${[title, body].filter(Boolean).join(": ").replace(/^(?=\d+(?:;|$))/, "Talos: ")}${ST}`];
  return sequences.map(sequence => env["TMUX"] ? throughTmux(sequence) : sequence).join("");
}
