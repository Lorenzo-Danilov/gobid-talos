import { readFileSync } from "node:fs";
import { extname } from "node:path";


export type ImageSupport = "kitty" | "iterm" | "none";

export function imageSupport(env: NodeJS.ProcessEnv): ImageSupport {
  if (env["TERM"] === "xterm-kitty" || env["KITTY_WINDOW_ID"]) return "kitty";
  const prog = env["TERM_PROGRAM"];
  if (prog === "iTerm.app" || prog === "WarpTerminal" || env["LC_TERMINAL"] === "iTerm2") return "iterm";
  return "none";
}

const IMAGE_EXT = new Set([".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp"]);

export function isImagePath(path: string): boolean {
  return IMAGE_EXT.has(extname(path).toLowerCase());
}

const DATA_URI_RE = /^data:image\/([a-z0-9.+-]+);base64,([A-Za-z0-9+/=\s]+)$/i;

export function isImageDataUri(s: string): boolean {
  return DATA_URI_RE.test(s.trim());
}

export function parseImageDataUri(s: string): { bytes: Buffer; mime: string } | null {
  const m = DATA_URI_RE.exec(s.trim());
  if (!m) return null;
  try {
    const bytes = Buffer.from(m[2]!.replace(/\s+/g, ""), "base64");
    if (bytes.length === 0) return null;
    return { bytes, mime: `image/${m[1]!.toLowerCase()}` };
  } catch {
    return null;
  }
}

export function unquotePath(s: string): string {
  const t = s.trim();
  if (t.length >= 2 && ((t[0] === '"' && t.at(-1) === '"') || (t[0] === "'" && t.at(-1) === "'"))) {
    return t.slice(1, -1);
  }
  return t;
}

export function encodeImage(bytes: Buffer, support: ImageSupport): string {
  if (support === "iterm") {
    const b64 = bytes.toString("base64");
    return `\x1b]1337;File=inline=1;size=${bytes.length}:${b64}\x07`;
  }
  if (support === "kitty") {
    const b64 = bytes.toString("base64");
    const chunkSize = 4096;
    let out = "";
    for (let i = 0; i < b64.length; i += chunkSize) {
      const chunk = b64.slice(i, i + chunkSize);
      const more = i + chunkSize < b64.length ? 1 : 0;
      const ctrl = i === 0 ? `a=T,f=100,m=${more}` : `m=${more}`;
      out += `\x1b_G${ctrl};${chunk}\x1b\\`;
    }
    return out;
  }
  return "";
}

export function renderImageFile(absPath: string, env: NodeJS.ProcessEnv): string | null {
  const support = imageSupport(env);
  if (support === "none") return null;
  try {
    return encodeImage(readFileSync(absPath), support);
  } catch {
    return null;
  }
}

export function renderImageBytes(bytes: Buffer, env: NodeJS.ProcessEnv): string | null {
  const support = imageSupport(env);
  if (support === "none") return null;
  return encodeImage(bytes, support) || null;
}
