import { accessSync, constants, existsSync, realpathSync } from "node:fs";
import { delimiter, isAbsolute, join } from "node:path";
import { PTY_HELPER } from "./pty-helper.js";
import { quoteForShell } from "./text.js";

export type PtyBackend = "python" | "script";
export interface PtyLaunch { readonly backend: PtyBackend; readonly command: string; readonly args: readonly string[] }
export interface PtyTools { readonly python?: string; readonly script?: string }

const APPLE_PYTHON_STUB = "/usr/bin/python3";
const APPLE_TOOLS = ["/Library/Developer/CommandLineTools/usr/bin/python3", "/Applications/Xcode.app/Contents/Developer/usr/bin/python3"];

function executable(name: string, env: NodeJS.ProcessEnv): string | undefined {
  return (env["PATH"] || "/usr/bin:/bin").split(delimiter).filter(isAbsolute).map(folder => join(folder, name)).find(path => {
    try { accessSync(path, constants.X_OK); return true; } catch { return false; }
  });
}

export function findPtyTools(env: NodeJS.ProcessEnv, platform: NodeJS.Platform = process.platform): PtyTools {
  if (platform === "win32") return {};
  const found = executable("python3", env), script = executable("script", env);
  const python = platform === "darwin" && found && realpathSync(found) === APPLE_PYTHON_STUB ? APPLE_TOOLS.find(path => existsSync(path)) : found;
  return { ...(python ? { python } : {}), ...(script ? { script } : {}) };
}

export function ptyLaunch(tools: PtyTools, command: readonly string[], columns: number, rows: number, platform: NodeJS.Platform = process.platform): PtyLaunch | undefined {
  if (tools.python) return { backend: "python", command: tools.python, args: ["-I", "-S", "-c", PTY_HELPER, String(columns), String(rows), ...command] };
  if (!tools.script) return undefined;
  const sized = `stty rows ${rows} cols ${columns} 2>/dev/null; exec ${command.map(quoteForShell).join(" ")}`;
  return { backend: "script", command: tools.script, args: platform === "linux" ? ["-qefc", sized, "/dev/null"] : ["-q", "/dev/null", "/bin/sh", "-c", sized] };
}

export function ptyUnavailableMessage(platform: NodeJS.Platform = process.platform): string {
  return platform === "win32"
    ? "I terminali interattivi non sono disponibili su Windows. Avvia Talos dentro WSL per usarli, oppure usa bash per i comandi che non chiedono nulla."
    : "I terminali interattivi richiedono python3 oppure il comando script, e qui non ci sono. Installa python3 e riprova.";
}

export function ptyFrame(kind: "D" | "R" | "C", body: Buffer = Buffer.alloc(0)): Buffer {
  const head = Buffer.alloc(5);
  head.write(kind, 0, "latin1");
  head.writeUInt32BE(body.length, 1);
  return Buffer.concat([head, body]);
}
