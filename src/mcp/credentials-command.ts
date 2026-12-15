import { spawn } from "node:child_process";
import { recordOrEmpty } from "../core/values.js";


export async function mcpHeadersHelper(command: string, env: NodeJS.ProcessEnv, cwd: string, signal?: AbortSignal): Promise<Record<string, string>> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(new Error("Autenticazione annullata")); return; }
    const child = spawn(process.platform === "win32" ? "cmd.exe" : "sh", process.platform === "win32" ? ["/d", "/s", "/c", command] : ["-c", command],
      { cwd, env, stdio: ["ignore", "pipe", "ignore"], detached: process.platform !== "win32", windowsHide: true });
    let text = "", settled = false;
    const stop = () => { try { if (process.platform !== "win32" && child.pid) process.kill(-child.pid, "SIGKILL"); else child.kill("SIGKILL"); } catch {} };
    const finish = (error?: Error) => {
      if (settled) return; settled = true; clearTimeout(timer); signal?.removeEventListener("abort", abort);
      if (error) { stop(); reject(error); return; }
      try { const value = recordOrEmpty(JSON.parse(text));
        if (!text.trim().startsWith("{") || Object.entries(value).some(([key, value]) => typeof value !== "string" || /[\r\n]/.test(value) || !/^[!#$%&'*+.^_`|~0-9a-z-]+$/i.test(key))) throw new Error();
        resolve(value as Record<string, string>);
      } catch { reject(new Error("headersHelper deve restituire un oggetto JSON di header testuali validi")); }
    };
    const abort = () => finish(new Error("Autenticazione annullata"));
    const timer = setTimeout(() => finish(new Error("headersHelper: tempo massimo di 10 secondi superato")), 10000);
    signal?.addEventListener("abort", abort, { once: true });
    child.stdout.on("data", (chunk: Buffer) => { text += chunk.toString(); if (text.length > 65536) finish(new Error("headersHelper: risposta troppo grande")); });
    child.on("error", () => finish(new Error("Impossibile avviare headersHelper")));
    child.on("close", code => finish(code === 0 ? undefined : new Error("headersHelper non riuscito")));
  });
}
