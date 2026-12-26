import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { terminalWidth } from "./terminal-text.js";
import { COPY_CODE_HREF } from "./code-copy.js";
import { fgRgb, mixRgb } from "./rgb.js";
import { themeColors } from "./theme-landscape.js";
import { REVIEW_CHANGES_HREF } from "./turn-summary.js";
import { tokenAnsi, type ThemeSpec } from "./theme.js";

export interface LinkButton { readonly row: number; readonly start: number; readonly end: number; readonly href: string }
export interface ButtonPalette { readonly face: string; readonly hover: string; readonly error: string; readonly details?: string; readonly detailsHover?: string; readonly context?: string }
const DETAILS_FACE = "\x1b[24m\x1b[38;2;165;175;187m";
const DETAILS_HOVER = "\x1b[4m\x1b[1m\x1b[38;2;235;237;242m";
export const DETAILS_LINK = "talos-details:toggle";
const DEFAULT_PALETTE: ButtonPalette = {
  face: "\x1b[24m\x1b[48;2;40;42;54m\x1b[38;2;235;237;242m",
  hover: "\x1b[24m\x1b[48;2;255;255;255m\x1b[38;2;0;0;0m\x1b[1m",
  error: "\x1b[24m\x1b[38;2;255;118;118m",
  details: DETAILS_FACE,
  detailsHover: DETAILS_HOVER,
};

function quietInks(spec: ThemeSpec): Pick<ButtonPalette, "details" | "detailsHover" | "error"> {
  const { background, text, accent, neutral, light } = themeColors(spec);
  return {
    details: "\x1b[24m" + fgRgb(light ? accent : neutral ? mixRgb(background, text, 0.7) : mixRgb(background, accent, 0.82)),
    detailsHover: "\x1b[4m\x1b[1m" + tokenAnsi(spec, "text"),
    error: "\x1b[24m" + tokenAnsi(spec, "error"),
  };
}

export function chatButtonPalette(spec: ThemeSpec | undefined): ButtonPalette | undefined {
  return !spec ? undefined : spec.mode === "light" || themeColors(spec).neutral ? buttonPalette(spec) : { ...DEFAULT_PALETTE, ...quietInks(spec) };
}

function lightButtonPalette(spec: ThemeSpec): ButtonPalette {
  const text = tokenAnsi(spec, "text"), selected = tokenAnsi(spec, "selectedBg", true);
  return {
    face: "\x1b[24m" + selected + tokenAnsi(spec, "accent"),
    hover: "\x1b[24m" + tokenAnsi(spec, "accent", true) + tokenAnsi(spec, "background") + "\x1b[1m",
    ...quietInks(spec),
    context: "\x1b[24m" + tokenAnsi(spec, "background", true) + text,
  };
}

export function buttonPalette(spec: ThemeSpec | undefined): ButtonPalette {
  if (!spec) return DEFAULT_PALETTE;
  if (spec.mode === "light") return lightButtonPalette(spec);
  return {
    face: "\x1b[24m" + tokenAnsi(spec, "selectedBg", true) + tokenAnsi(spec, "accent"),
    hover: "\x1b[24m" + tokenAnsi(spec, "accent", true) + tokenAnsi(spec, "background") + "\x1b[1m",
    ...quietInks(spec),
  };
}

export function buttonFace(text: string, palette: ButtonPalette = DEFAULT_PALETTE): string {
  return palette.face + "[ " + text.replace(/\x1b\[[0-9;:]*m/g, "").trim() + " ]\x1b[0m";
}

export function detailsFace(text: string, palette: ButtonPalette = DEFAULT_PALETTE): string {
  return (palette.details ?? DETAILS_FACE) + text.replace(/\x1b\[[0-9;:]*m/g, "").trim() + "\x1b[0m";
}

export function linkDetailsButtons(line: string, palette: ButtonPalette = DEFAULT_PALETTE): string {
  const face = palette.details ?? DETAILS_FACE;
  if (!line.includes(face)) return line;
  return line.split(face).map((part, index) => {
    if (!index) return part;
    const end = part.indexOf("\x1b[0m");
    if (end < 0 || !/^[▸▾] /.test(part)) return face + part;
    return "\x1b]8;;" + DETAILS_LINK + "\x1b\\" + face + part.slice(0, end) + "\x1b]8;;\x1b\\" + part.slice(end);
  }).join("");
}

export function errorFace(text: string, width: number, palette: ButtonPalette = DEFAULT_PALETTE): string {
  const plain = text.replace(/\x1b\[[0-9;:]*m/g, "");
  return palette.error + plain + " ".repeat(Math.max(0, width - terminalWidth(plain))) + "\x1b[0m";
}

const PANEL_LINK = "talos-tasks:";
export const QUEUE_LINK = "talos-queue:";
const CONTEXT_LINK = "talos-context:";
const SELF_STYLED_LINKS = [PANEL_LINK, QUEUE_LINK, "talos-prompt:", COPY_CODE_HREF, "talos-wide:", REVIEW_CHANGES_HREF] as const;
export const TIP_LINK = "https://gobidgroup.com";
const QUIET_LINKS = [DETAILS_LINK, TIP_LINK, "talos-detail:", "talos-command-", "talos-process:", "talos-live-file:"] as const;
const SIDEBAR_LINKS = ["talos-sidebar:", "talos-chat:", "talos-session:"] as const;
export const isSidebarLink = (href: string): boolean => SIDEBAR_LINKS.some(prefix => href.startsWith(prefix));

export function styleBefore(text: string): string {
  let active = "";
  for (const [code] of text.matchAll(/\x1b\[[0-9;:]*m/g)) active = code === "\x1b[0m" || code === "\x1b[m" ? "" : active + code;
  return active;
}

function columnAt(prefix: string): number {
  const jumps = [...prefix.matchAll(/\x1b\[(\d+)G/g)];
  const jump = jumps.at(-1);
  if (!jump) return terminalWidth(prefix) + 1;
  return Number(jump[1]) + terminalWidth(prefix.slice(jump.index! + jump[0].length));
}

export function renderLinkButtons(rows: readonly string[], pointer?: { x: number; y: number }, palette: ButtonPalette = DEFAULT_PALETTE): { rows: string[]; links: LinkButton[] } {
  const links: LinkButton[] = [];
  const painted = rows.map((row, index) => {
    const pattern = /\x1b\]8;[^;]*;([^\x1b\x07]+)(?:\x1b\\|\x07)([\s\S]*?)\x1b\]8;;(?:\x1b\\|\x07)/g;
    return row.replace(pattern, (_whole: string, href: string, label: string, offset: number) => {
      const start = columnAt(row.slice(0, offset));
      const end = start + terminalWidth(label) - 1;
      links.push({ row: index + 1, start, end, href });
      const active = pointer?.y === index + 1 && pointer.x >= start && pointer.x <= end;
      const context = styleBefore(row.slice(0, offset));
      if (!active && SELF_STYLED_LINKS.some(prefix => href.startsWith(prefix))) return label + "\x1b[0m" + context;
      if (isSidebarLink(href)) return (active ? "\x1b[4m" + label.replace(/\x1b\[0?m/g, "$&\x1b[4m") : label) + "\x1b[0m" + context;
      if (href.startsWith("talos-detail:") && !active && /\x1b\[48;/.test(label)) return label + "\x1b[0m" + context;
      const code = QUIET_LINKS.some(prefix => href.startsWith(prefix)) ? (active ? palette.detailsHover ?? DETAILS_HOVER : palette.details ?? DETAILS_FACE)
        : active ? palette.hover : href.startsWith(CONTEXT_LINK) ? palette.context ?? palette.face : palette.face;
      return code + label.replace(/\x1b\[[0-9;:]*m/g, "") + "\x1b[0m" + context;
    });
  });
  return { rows: painted, links };
}

export function linkOpenCommand(href: string, platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env): { command: string; args: string[] } | undefined {
  let url: URL;
  try { url = new URL(href); } catch { return undefined; }
  if (!["http:", "https:", "mailto:", "file:"].includes(url.protocol)) return undefined;
  let target = href;
  const wsl = platform === "linux" && !!(env["WSL_DISTRO_NAME"] || env["WSL_INTEROP"]);
  if (url.protocol === "file:" && (wsl || platform === "win32")) {
    if (wsl) {
      let path: string;
      try { path = fileURLToPath(url); } catch { return undefined; }
      target = /^\/mnt\/[a-z]\//i.test(path) ? path[5]!.toUpperCase() + ":\\" + path.slice(7).replace(/\//g, "\\")
        : `\\\\wsl.localhost\\${env["WSL_DISTRO_NAME"] || "Ubuntu"}${path.replace(/\//g, "\\")}`;
    } else {
      const path = decodeURIComponent(url.pathname).replace(/\//g, "\\");
      target = url.hostname ? `\\\\${url.hostname}${path}` : path.replace(/^\\(?=[a-z]:)/i, "");
    }
  }
  if (platform === "win32" || wsl) {
    const data = Buffer.from(target, "utf8").toString("base64");
    const script = "$ErrorActionPreference = 'Stop'; $target = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('"
      + data + "')); Start-Process -FilePath $target -ErrorAction Stop";
    return { command: "powershell.exe", args: ["-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(script, "utf16le").toString("base64")] };
  }
  return { command: platform === "darwin" ? "open" : "xdg-open", args: [target] };
}

export async function openLinkButton(href: string): Promise<boolean> {
  const spec = linkOpenCommand(href);
  if (!spec) return false;
  return new Promise(resolve => {
    const child = spawn(spec.command, spec.args, { shell: false, stdio: "ignore", windowsHide: true });
    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true; clearTimeout(timer); resolve(ok);
    };
    const timer = setTimeout(() => { child.kill(); finish(false); }, 8000);
    child.once("error", () => finish(false));
    child.once("close", code => finish(code === 0));
  });
}
