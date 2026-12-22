import { spawn, type ChildProcess } from "node:child_process";
import { COMPUTER_OVERLAY_SCRIPT } from "./computer-overlay-script.js";
import { isWsl, wslPowerShellPath } from "./computer-wsl.js";

/**
 * What Talos does on the desktop, made visible: a cursor glides to each control it acts on and the keys it presses show
 * for a moment at the bottom right (Windows and WSL). On while Gobid Dive listens, or always with TALOS_COMPUTER_OVERLAY=1
 * (never with 0). Typed text never reaches the overlay: only how many characters, or that a vault value was typed.
 */

export type OverlayEvent =
  | { readonly t: "point"; readonly x: number; readonly y: number; readonly kind: string; readonly toX?: number; readonly toY?: number }
  | { readonly t: "keys"; readonly chords?: readonly (readonly string[])[]; readonly times?: number; readonly label?: string }
  | { readonly t: "voice"; readonly state: "listening" | "partial" | "sent" | "off"; readonly text?: string };

/** The call being run, so key names and batch steps can be read from what the model asked for. */
export interface OverlayCall { readonly name: string; readonly input: Readonly<Record<string, unknown>> }

const MODIFIERS = new Set(["CTRL", "CONTROL", "ALT", "SHIFT", "WIN", "META", "CMD", "SUPER", "LWIN", "RWIN"]);
const NAMES: Readonly<Record<string, string>> = {
  CTRL: "Ctrl", CONTROL: "Ctrl", ALT: "Alt", SHIFT: "Shift", WIN: "Win", LWIN: "Win", RWIN: "Win", META: "Win", CMD: "Win", SUPER: "Win",
  ESC: "Esc", ESCAPE: "Esc", ENTER: "Enter", RETURN: "Enter", DEL: "Del", DELETE: "Del", BACKSPACE: "Backspace", BACK: "Backspace",
  TAB: "Tab", SPACE: "Space", PGUP: "PgUp", PAGEUP: "PgUp", PGDN: "PgDn", PAGEDOWN: "PgDn", HOME: "Home", END: "End", INSERT: "Ins", INS: "Ins",
  UP: "↑", DOWN: "↓", LEFT: "←", RIGHT: "→", ARROWUP: "↑", ARROWDOWN: "↓", ARROWLEFT: "←", ARROWRIGHT: "→",
};

export function keyName(raw: string): string {
  const key = raw.trim().replace(/^VK_/i, "").replace(/[\s_-]+/g, "").toUpperCase();
  if (NAMES[key]) return NAMES[key]!;
  if (key.length === 1 || /^F\d{1,2}$/.test(key) || /^0X[0-9A-F]+$/.test(key)) return key;
  return key.charAt(0) + key.slice(1).toLowerCase();
}

/** The chords of computer_key's keys, read like the tool does: ["CTRL+L","DELETE"] are two, ["CTRL","A"] is one. */
export function keyChordNames(keys: unknown): string[][] {
  const list = (Array.isArray(keys) ? keys : [keys]).filter((k): k is string => typeof k === "string" && k.trim() !== "");
  const flat = list.length > 1 && list.every(k => !/[+\s]/.test(k.trim())) && list.slice(0, -1).every(k => MODIFIERS.has(keyName(k).toUpperCase()));
  const chords = flat ? [list] : list.map(k => k.split("+"));
  return chords.slice(0, 12).map(chord => chord.map(keyName).filter(Boolean)).filter(chord => chord.length > 0);
}

const typed = (count: unknown) => typeof count === "number" && count > 0 ? `Scrive ${count} ${count === 1 ? "carattere" : "caratteri"}` : undefined;
const VAULT_LABEL = "Valore del vault";

function pointKind(action: string, mouse: Record<string, unknown> | undefined): string {
  switch (action) {
    case "computer_click": return mouse?.["button"] === "right" ? "right" : Number(mouse?.["clicks"] ?? 1) > 1 ? "double" : "click";
    case "computer_fill": case "computer_type": return "type";
    case "computer_scroll": return "scroll";
    case "computer_drag": return "drop";
    default: return "click";
  }
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

/** The overlay events for one Computer Use state event. */
export function overlayEvents(event: Readonly<Record<string, unknown>>, call?: OverlayCall): OverlayEvent[] {
  if (event["phase"] !== "start") return [];
  const out: OverlayEvent[] = [];
  const pointer = record(event["pointer"]);
  const action = String(event["action"] ?? "");
  if (event["type"] === "action") {
    const input = record(event["input"]), mouse = record(input?.["mouse"]), keyboard = record(input?.["keyboard"]);
    if (pointer && Number.isFinite(pointer["x"]) && Number.isFinite(pointer["y"])) {
      const x = Number(pointer["x"]), y = Number(pointer["y"]);
      const drag = action === "computer_drag" && mouse ? { toX: x + Number(mouse["dx"] ?? 0), toY: y + Number(mouse["dy"] ?? 0) } : {};
      out.push({ t: "point", x, y, kind: pointKind(action, mouse), ...drag });
    }
    if (action === "computer_key") {
      const chords = keyChordNames(call?.name === "computer_key" ? call.input["keys"] : undefined);
      const repeat = Number(call?.input["repeat"] ?? 1);
      if (chords.length) out.push({ t: "keys", chords, ...(repeat > 1 ? { times: repeat } : {}) });
    } else if (keyboard) {
      const keys = Array.isArray(keyboard["keys"]) ? keyboard["keys"].filter((k): k is string => typeof k === "string") : [];
      const label = keyboard["secret"] === true ? VAULT_LABEL : typed(keyboard["characterCount"]);
      if (keys.length || label) out.push({ t: "keys", ...(keys.length ? { chords: [keys.map(keyName)] } : {}), ...(label ? { label } : {}) });
    }
    return out;
  }
  if (event["type"] === "batch_step") {
    const steps = call?.name === "computer_batch" && Array.isArray(call.input["steps"]) ? call.input["steps"] : [];
    const step = record(steps[Number(event["stepIndex"]) - 1]) ?? {};
    const kind = String(step["action"] ?? action.replace(/^computer_/, ""));
    if (pointer && Number.isFinite(pointer["x"]) && Number.isFinite(pointer["y"])) {
      out.push({ t: "point", x: Number(pointer["x"]), y: Number(pointer["y"]),
        kind: kind === "fill" || kind === "type" ? "type" : kind === "scroll" ? "scroll" : Number(step["clicks"] ?? 1) > 1 ? "double" : "click" });
    }
    if (kind === "key") {
      const chords = keyChordNames(step["keys"]);
      if (chords.length) out.push({ t: "keys", chords });
    } else if (kind === "fill" || kind === "type") {
      const secret = typeof step["vault_secret"] === "string" || typeof step["vault_text"] === "string" || typeof step["text"] !== "string";
      const label = secret ? VAULT_LABEL : typed((step["text"] as string).length);
      const enter = step["submit"] === true ? { chords: [["Enter"]] } : {};
      if (label) out.push({ t: "keys", ...enter, label });
    }
  }
  return out;
}

export function computerOverlayWanted(env: NodeJS.ProcessEnv, dive: boolean): boolean {
  const setting = env["TALOS_COMPUTER_OVERLAY"]?.trim();
  if (setting === "0") return false;
  return setting === "1" || dive;
}

let diveListening = false;
const overlays = new Set<ComputerOverlay>();
let shared: ComputerOverlay | undefined;

/** Gobid Dive turns the overlay on while it listens. */
export function setDiveOverlay(on: boolean): void {
  diveListening = on;
  if (!on) for (const overlay of overlays) overlay.refresh();
}

/** One overlay process for the whole Talos process: Computer Use and Dive draw on the same windows. */
export function sharedComputerOverlay(env: NodeJS.ProcessEnv = process.env, platform?: string): ComputerOverlay {
  shared ??= new ComputerOverlay({ env, ...(platform ? { platform } : {}) });
  return shared;
}

/** The island at the top for a Dive status: a capsule while listening, the transcript while it is heard and once sent. */
export function diveVoiceEvent(status: { readonly kind: string; readonly text?: string }): OverlayEvent | undefined {
  const text = status.text?.trim() ?? "";
  switch (status.kind) {
    case "listening": return { t: "voice", state: "listening" };
    case "talking": return { t: "voice", state: "partial", text: "…" };
    case "partial": return text ? { t: "voice", state: "partial", text } : { t: "voice", state: "listening" };
    case "sent": return text ? { t: "voice", state: "sent", text } : undefined;
    case "stopped": case "error": return { t: "voice", state: "off" };
    default: return undefined;
  }
}

/** Dive's status to the overlay: on while listening, the transcript in the island, off (after the island closes) when it stops. */
export function showDiveVoice(status: { readonly kind: string; readonly text?: string }, overlay: ComputerOverlay = sharedComputerOverlay()): void {
  const event = diveVoiceEvent(status);
  if (!event || event.t !== "voice") return;
  if (event.state !== "off") { diveListening = true; overlay.send([event]); return; }
  diveListening = false;
  overlay.send([event], true);
  setTimeout(() => { if (!diveListening) for (const item of overlays) item.refresh(); }, 900).unref?.();
}

export type OverlaySpawn = (executable: string, args: readonly string[]) => ChildProcess;

export class ComputerOverlay {
  private child?: ChildProcess;
  private broken = false;

  constructor(private readonly options: {
    readonly env: NodeJS.ProcessEnv;
    readonly platform?: string;
    readonly spawn?: OverlaySpawn;
  }) {
    overlays.add(this);
  }

  get wanted(): boolean { return computerOverlayWanted(this.options.env, diveListening); }

  private executable(): string | undefined {
    const platform = this.options.platform ?? process.platform;
    if (platform === "win32") return "powershell.exe";
    return isWsl(this.options.env, platform) ? wslPowerShellPath(this.options.env) : undefined;
  }

  private start(): ChildProcess | undefined {
    if (this.child || this.broken) return this.child;
    const executable = this.executable();
    if (!executable) { this.broken = true; return undefined; }
    const args = ["-NoProfile", "-NonInteractive", "-STA", "-ExecutionPolicy", "Bypass", "-EncodedCommand", Buffer.from(COMPUTER_OVERLAY_SCRIPT, "utf16le").toString("base64")];
    try {
      const child = (this.options.spawn ?? ((file, list) => spawn(file, [...list], { stdio: ["pipe", "ignore", "ignore"], windowsHide: true })))(executable, args);
      child.on("error", () => { this.broken = true; this.child = undefined; });
      child.on("exit", () => { if (this.child === child) this.child = undefined; });
      child.stdin?.on("error", () => {});
      child.unref();
      (child.stdin as unknown as { unref?: () => void } | null)?.unref?.();
      this.child = child;
      return child;
    } catch {
      this.broken = true;
      return undefined;
    }
  }

  /** Shows a Computer Use state event, if the overlay is on. */
  show(event: Readonly<Record<string, unknown>>, call?: OverlayCall): void {
    if (!this.wanted) { this.close(); return; }
    this.send(overlayEvents(event, call));
  }

  /** Writes overlay events; `onlyIfOpen` never starts the process (to say goodbye to an island already shown). */
  send(events: readonly OverlayEvent[], onlyIfOpen = false): void {
    if (!events.length) return;
    if (onlyIfOpen ? !this.child : !this.wanted) return;
    const child = this.start();
    if (!child?.stdin?.writable) return;
    for (const item of events) child.stdin.write(JSON.stringify(item) + "\n");
  }

  refresh(): void { if (!this.wanted) this.close(); }

  close(): void {
    const child = this.child;
    this.child = undefined;
    if (child?.stdin?.writable) child.stdin.end();
  }
}

process.once("exit", () => { for (const overlay of overlays) overlay.close(); });
