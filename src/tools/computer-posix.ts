import { errorText } from "../core/values.js";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Tool, ToolContext } from "../core/types.js";

export type DesktopRunner = (file: string, args: readonly string[], signal: AbortSignal) => Promise<string>;
export const runDesktopCommand: DesktopRunner = (file, args, signal) => new Promise((resolve, reject) => {
  execFile(file, [...args], { signal, timeout: 15_000, maxBuffer: 4_000_000, encoding: "utf8" }, (error, out, stderr) => {
    if (error) reject(new Error(`${file}: ${stderr.trim() || error.message}. Verifica installazione, sessione grafica e permessi desktop.`));
    else resolve(out.trim());
  });
});

const requiredString = (value: unknown, label: string): string => {
  if (typeof value !== "string" || !value.trim() || value.length > 4000 || value.includes("\0")) throw new Error(`${label} non valido.`);
  return value;
};
const requiredInteger = (value: unknown, label: string, min = 0, max = 100_000): number => {
  if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) throw new Error(`${label} non valido.`);
  return value;
};
const schemaString = { type: "string" };
const schemaNumber = { type: "integer" };

export function posixComputerTools(platform: "darwin" | "linux", env: NodeJS.ProcessEnv, run: DesktopRunner = runDesktopCommand): readonly Tool[] {
  const mac = platform === "darwin";
  const wsl = !mac && Boolean(env["WSL_DISTRO_NAME"] || env["WSL_INTEROP"]);
  let target: string | undefined;
  const check = () => {
    if (!mac && (env["XDG_SESSION_TYPE"] === "wayland" || env["WAYLAND_DISPLAY"])) {
      throw new Error(wsl
        ? "WSL/WSLg: il backend Linux non controlla il desktop Windows e il controllo globale Wayland non è disponibile. Per il desktop Windows avvia Talos nativamente su Windows."
        : "Wayland: controllo globale non disponibile. Usa una sessione X11; nessun bypass del consenso del compositor o fallback XWayland parziale.");
    }
    if (!mac && !env["DISPLAY"]) throw new Error("Nessun DISPLAY X11. Serve una sessione desktop locale, non headless/SSH.");
  };
  const command = (ctx: ToolContext, file: string, args: readonly string[]) => {
    if (ctx.signal.aborted) throw new Error("Computer Use interrotto.");
    return run(file, args, ctx.signal);
  };
  const apple = (ctx: ToolContext, source: string, args: readonly string[] = []) => command(ctx, "/usr/bin/osascript", ["-e", `on run argv\n${source}\nend run`, "--", ...args]);
  const focus = async (ctx: ToolContext) => {
    if (!target) throw new Error("Esegui computer_attach prima di inviare input.");
    if (mac) await apple(ctx, 'tell application "System Events" to set frontmost of first application process whose unix id is (item 1 of argv as integer) to true', [target]);
    else await command(ctx, "xdotool", ["windowactivate", "--sync", target]);
  };
  const tool = (name: string, description: string, properties: Record<string, unknown>, required: string[], action: (input: Record<string, unknown>, ctx: ToolContext) => Promise<unknown>): Tool => ({
    name, description, schema: { type: "object", properties, required, additionalProperties: false },
    handler: async (input, ctx) => {
      try { if (ctx.signal.aborted) throw new Error("Computer Use interrotto."); check(); return await action(input, ctx) as Awaited<ReturnType<Tool["handler"]>>; }
      catch (error) { return { output: errorText(error), isError: true }; }
    },
  });
  return [
    { name: "computer_status", description: "Diagnostica backend desktop e prerequisiti senza leggere lo schermo.", schema: { type: "object", properties: {} }, handler: async () => ({ output: JSON.stringify({ platform, environment: wsl ? "wsl" : "native", ...(wsl ? { windowsDesktopControl: false } : {}), backend: mac ? "macOS Accessibility + cliclick" : "X11 + xdotool", availableSession: mac || Boolean(env["DISPLAY"]) && !env["WAYLAND_DISPLAY"] && env["XDG_SESSION_TYPE"] !== "wayland", prerequisites: mac ? ["Registrazione schermo e Accessibilità per terminale/runtime", "cliclick installato (brew install cliclick)"] : ["Sessione X11 locale", "xdotool", "ImageMagick: import"], limitations: wsl ? "WSL/WSLg: questo backend gestisce soltanto applicazioni Linux in una sessione X11 compatibile, non il desktop o le applicazioni Windows. Wayland non supportato. Per controllare Windows avvia Talos nativamente su Windows." : "Nessuna UI Automation Windows/RAC; coordinate desktop native, non coordinate PNG ridimensionato." }) }) },
    tool("computer_processes", "Elenca applicazioni visibili (macOS: PID) o finestre X11 (ID), da usare con computer_attach.", {}, [], async (_, ctx) => ({ output: mac
      ? await apple(ctx, 'tell application "System Events"\nset rows to ""\nrepeat with p in (application processes whose background only is false)\nset rows to rows & (unix id of p as text) & tab & (name of p) & linefeed\nend repeat\nreturn rows\nend tell')
      : await command(ctx, "xdotool", ["search", "--onlyvisible", "--name", "."]) })),
    tool("computer_attach", "Collega e porta in primo piano un PID macOS o window ID X11 restituito da computer_processes.", { target: schemaString }, ["target"], async (input, ctx) => {
      const next = requiredString(input["target"], "target");
      if (!/^\d{1,12}$/.test(next)) throw new Error("target deve essere un identificatore numerico.");
      const previous = target; target = next;
      try { await focus(ctx); } catch (error) { target = previous; throw error; }
      return { output: `Target collegato: ${target}. Usa computer_snapshot per osservare prima di agire.` };
    }),
    tool("computer_snapshot", "Cattura desktop intero in PNG come immagine. Può includere altre app e dati sensibili; non è una cattura isolata del target.", {}, [], async (_, ctx) => {
      const dir = await mkdtemp(join(tmpdir(), "talos-desktop-"));
      try {
        const path = join(dir, "screen.png");
        if (mac) await command(ctx, "/usr/sbin/screencapture", ["-x", "-t", "png", path]);
        else await command(ctx, "import", ["-window", "root", path]);
        const bytes = await readFile(path);
        if (bytes.length > 12_000_000 || bytes.length < 24 || bytes.subarray(0, 8).toString("hex") !== "89504e470d0a1a0a") throw new Error("Screenshot PNG non valido o oltre 12 MB.");
        return { content: [{ type: "text", text: JSON.stringify({ width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20), coordinates: "desktop native; su Retina i pixel PNG possono differire dai punti mouse", target: target ?? null }) }, { type: "image", mimeType: "image/png", data: bytes.toString("base64") }] };
      } finally { await rm(dir, { recursive: true, force: true }); }
    }),
    tool("computer_click", "Click su coordinate native del desktop dopo attach. Osserva lo screenshot e verifica l'esito; su Retina usa punti desktop.", { x: schemaNumber, y: schemaNumber, button: { type: "string", enum: ["left", "right"] } }, ["x", "y"], async (input, ctx) => {
      const x = requiredInteger(input["x"], "x"), y = requiredInteger(input["y"], "y");
      if (input["button"] !== undefined && !["left", "right"].includes(String(input["button"]))) throw new Error("button non valido.");
      await focus(ctx);
      await command(ctx, mac ? "cliclick" : "xdotool", mac ? [`${input["button"] === "right" ? "rc" : "c"}:${x},${y}`] : ["mousemove", "--sync", String(x), String(y), "click", input["button"] === "right" ? "3" : "1"]);
      return { output: "Click inviato. Verifica con computer_snapshot; invio non equivale a successo dell'azione." };
    }),
    tool("computer_scroll", "Scorre il target focalizzato. Linux: rotella X11; macOS: tasti pagina, non movimento pixel preciso.", { direction: { type: "string", enum: ["up", "down"] }, amount: schemaNumber }, ["direction"], async (input, ctx) => {
      if (input["direction"] !== "up" && input["direction"] !== "down") throw new Error("direction non valida.");
      const amount = requiredInteger(input["amount"] ?? 1, "amount", 1, 20);
      await focus(ctx);
      await command(ctx, mac ? "cliclick" : "xdotool", mac
        ? Array.from({ length: amount }, () => `kp:${input["direction"] === "up" ? "page-up" : "page-down"}`)
        : ["click", "--repeat", String(amount), "--delay", "50", input["direction"] === "up" ? "4" : "5"]);
      return { output: "Scorrimento inviato. Verifica la posizione con computer_snapshot." };
    }),
    tool("computer_type", "Digita testo nel controllo già focalizzato del target. Non cambia clipboard e non preme Invio.", { text: schemaString }, ["text"], async (input, ctx) => {
      const text = requiredString(input["text"], "text"); await focus(ctx);
      await command(ctx, mac ? "cliclick" : "xdotool", mac ? [`t:${text}`] : ["type", "--clearmodifiers", "--", text]);
      return { output: "Testo inviato; verifica il controllo prima di proseguire." };
    }),
    tool("computer_key", "Invia un tasto discreto: enter, tab, escape, backspace, up, down, left, right. Non accetta codice o combinazioni arbitrarie.", { key: { type: "string", enum: ["enter", "tab", "escape", "backspace", "up", "down", "left", "right"] } }, ["key"], async (input, ctx) => {
      const keys: Record<string, [string, string]> = { enter: ["return", "Return"], tab: ["tab", "Tab"], escape: ["esc", "Escape"], backspace: ["delete", "BackSpace"], up: ["arrow-up", "Up"], down: ["arrow-down", "Down"], left: ["arrow-left", "Left"], right: ["arrow-right", "Right"] };
      const keyName = String(input["key"]);
      const key = Object.hasOwn(keys, keyName) ? keys[keyName] : undefined; if (!key) throw new Error("key non valido."); await focus(ctx);
      await command(ctx, mac ? "cliclick" : "xdotool", mac ? [`kp:${key[0]}`] : ["key", "--clearmodifiers", key[1]]);
      return { output: "Tasto inviato; verifica l'esito." };
    }),
  ];
}
