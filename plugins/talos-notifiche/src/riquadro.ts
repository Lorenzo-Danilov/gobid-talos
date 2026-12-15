import { spawn } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { RADICE, datiDir, leggiImpostazioni, talosDir } from "./impostazioni.ts";
import { POWERSHELL, fileAttuale, garantisciSuono } from "./suoni.ts";
import { tr } from "./lingua.ts";
import { coloriRiquadro } from "./temi.ts";

export type TipoNotifica = "fine" | "conferma" | "domanda";

export function titolo(tipo: TipoNotifica): string {
  if (tipo === "fine") return tr("Talos ha finito", "Talos has finished");
  if (tipo === "conferma") return tr("Talos chiede una conferma", "Talos asks for a confirmation");
  return tr("Talos ti fa una domanda", "Talos asks you a question");
}

export interface Notifica {
  titolo: string;
  corpo: string;
  cwd: string;
  sessionId?: string;
  pid?: number;
}

export function corto(testo: unknown, max = 180): string {
  const s = String(testo ?? "").replace(/\s+/g, " ").trim();
  return s.length > max ? s.slice(0, max - 1) + "\u2026" : s;
}

export function sessioneCorta(id: string | undefined): string {
  if (!id) return "";
  const p = id.split("-");
  return p.length >= 2 && p[0] === "s" ? p[1] : corto(id, 20);
}

export function nomeSessione(id: string | undefined): string {
  if (!id || !/^[\w-]+$/.test(id)) return "";
  try {
    const progetti = join(talosDir(), "projects");
    for (const d of readdirSync(progetti)) {
      const f = join(progetti, d, "sessions", `${id}.jsonl`);
      if (!existsSync(f)) continue;
      const testo = readFileSync(f, "utf8");
      const i = testo.lastIndexOf('{"type":"meta","name"');
      if (i < 0) return "";
      const fine = testo.indexOf("\n", i);
      const riga: unknown = JSON.parse(testo.slice(i, fine < 0 ? undefined : fine));
      const nome = riga && typeof riga === "object" ? (riga as Record<string, unknown>).name : undefined;
      return typeof nome === "string" ? nome : "";
    }
  } catch { }
  return "";
}

function data(d = new Date()): string {
  const z = (n: number): string => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())} ${z(d.getHours())}:${z(d.getMinutes())}:${z(d.getSeconds())}`;
}

export function registra(tipo: string, campi: Record<string, unknown>): void {
  try {
    mkdirSync(datiDir(), { recursive: true });
    const f = join(datiDir(), "eventi.log");
    const dettagli = Object.entries(campi)
      .filter(([, v]) => v !== undefined && v !== "")
      .map(([k, v]) => `${k}=${corto(v, 120)}`)
      .join(" | ");
    appendFileSync(f, `${data()} ${tipo} ${dettagli}\n`, "utf8");
    if (statSync(f).size > 200 * 1024) {
      writeFileSync(f, readFileSync(f, "utf8").split("\n").slice(-200).join("\n"), "utf8");
    }
  } catch { }
}

export function ultimoEvento(): string {
  try {
    const righe = readFileSync(join(datiDir(), "eventi.log"), "utf8").trim().split(/\r?\n/);
    return (righe[righe.length - 1] ?? "").split(" ").slice(0, 3).join(" ") || "";
  } catch {
    return "";
  }
}

export function datiRiquadro(n: Notifica): Record<string, unknown> {
  const imp = leggiImpostazioni();
  return {
    evento: n.titolo,
    cartella: n.cwd ? basename(n.cwd) : "",
    sessione: sessioneCorta(n.sessionId),
    corpo: n.corpo || tr("Torna al terminale.", "Go back to the terminal."),
    secondi: imp.secondi,
    entrata: imp.entrata,
    uscita: imp.uscita,
    muto: !imp.suono || Boolean(process.env.TALOS_NOTIFICA_MUTO),
    pid: n.pid ?? process.pid,
    scheda: nomeSessione(n.sessionId),
    wav: fileAttuale(),
    dati: datiDir(),
    ...coloriRiquadro(),
  };
}

export const MAX_RIQUADRI = 4;
const FINESTRA_MS = 10_000;
const aperti: number[] = [];

export function mostraRiquadro(n: Notifica): boolean {
  if (process.platform !== "win32") return false;
  if (!leggiImpostazioni().attive) return false;
  const ora = Date.now();
  while (aperti.length && ora - (aperti[0] ?? 0) > FINESTRA_MS) aperti.shift();
  if (aperti.length >= MAX_RIQUADRI) {
    registra("Saltato", { motivo: "troppi riquadri insieme", titolo: n.titolo });
    return false;
  }
  aperti.push(ora);
  garantisciSuono();
  const json = JSON.stringify(datiRiquadro(n));
  const p = spawn(
    POWERSHELL,
    ["-NoProfile", "-STA", "-ExecutionPolicy", "Bypass", "-WindowStyle", "Hidden", "-File", join(RADICE, "scripts", "popup.ps1"), "-J", Buffer.from(json, "utf8").toString("base64")],
    { windowsHide: true, stdio: "ignore" },
  );
  p.on("error", () => {});
  p.unref();
  return true;
}
