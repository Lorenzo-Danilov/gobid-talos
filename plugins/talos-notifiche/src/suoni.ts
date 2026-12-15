import { spawn } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cambiaImpostazioni, datiDir } from "./impostazioni.ts";
import type { Impostazioni } from "./impostazioni.ts";
import { tr } from "./lingua.ts";

export const POWERSHELL: string = join(process.env.SystemRoot || "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");

const MEDIA = (): string => join(process.env.SystemRoot || "C:\\Windows", "Media");
const GIT = "C:\\Program Files\\Git\\usr\\share\\mintty\\sounds";

interface Nota {
  t0: number;
  durata: number;
  freq: number;
  volume: number;
}

export interface Suono {
  id: string;
  nome: string;
  nomeEn: string;
  info: string;
  infoEn: string;
  sorgente?: () => string;
  marimba?: { durata: number; volume: number; note: Nota[] };
}

export const SUONI: readonly Suono[] = [
  { id: "g4-selezione", nome: "Selezione (Git)", nomeEn: "Selection (Git)", info: "click elettronico breve", infoEn: "short electronic click", sorgente: () => join(GIT, "synthetic-select.wav") },
  { id: "w1-calendario", nome: "Windows Calendario", nomeEn: "Windows Calendar", info: "notifica calendario di Windows 11, morbida", infoEn: "Windows 11 calendar notification, soft", sorgente: () => join(MEDIA(), "Windows Notify Calendar.wav") },
  { id: "w2-messaggi", nome: "Windows Messaggi", nomeEn: "Windows Messages", info: "notifica messaggi di Windows 11", infoEn: "Windows 11 messages notification", sorgente: () => join(MEDIA(), "Windows Notify Messaging.wav") },
  { id: "w3-email", nome: "Windows Email", nomeEn: "Windows Email", info: "notifica posta di Windows 11", infoEn: "Windows 11 mail notification", sorgente: () => join(MEDIA(), "Windows Notify Email.wav") },
  { id: "w4-generica", nome: "Windows Generica", nomeEn: "Windows Generic", info: "notifica di sistema di Windows 11", infoEn: "Windows 11 system notification", sorgente: () => join(MEDIA(), "Windows Notify System Generic.wav") },
  { id: "w5-vicinanza", nome: "Windows Vicinanza", nomeEn: "Windows Proximity", info: "suono di collegamento, rotondo", infoEn: "connection sound, round", sorgente: () => join(MEDIA(), "Windows Proximity Notification.wav") },
  { id: "w6-barra", nome: "Windows Barra info", nomeEn: "Windows Info bar", info: "tocco cortissimo e leggero", infoEn: "very short and light touch", sorgente: () => join(MEDIA(), "Windows Information Bar.wav") },
  { id: "g1-goccia", nome: "Goccia (Git)", nomeEn: "Drop (Git)", info: "goccia d'acqua bassa, cortissima", infoEn: "low water drop, very short", sorgente: () => join(GIT, "ambient-drip-lo.wav") },
  { id: "g2-bongo", nome: "Bongo (Git)", nomeEn: "Bongo (Git)", info: "colpo di legno, basso e caldo", infoEn: "wood hit, low and warm", sorgente: () => join(GIT, "percussive-bongo-lo.wav") },
  { id: "g3-bloop", nome: "Bloop (Git)", nomeEn: "Bloop (Git)", info: "bolla morbida", infoEn: "soft bubble", sorgente: () => join(GIT, "keybloop.wav") },
  {
    id: "m1-marimba", nome: "Marimba", nomeEn: "Marimba", info: "due note di legno, gravi", infoEn: "two low wooden notes",
    marimba: { durata: 0.75, volume: 0.42, note: [{ t0: 0, durata: 0.55, freq: 440, volume: 0.9 }, { t0: 0.13, durata: 0.62, freq: 659.25, volume: 1 }] },
  },
  {
    id: "m2-marimba-bassa", nome: "Marimba bassa", nomeEn: "Low marimba", info: "una nota di legno, calda", infoEn: "one warm wooden note",
    marimba: { durata: 0.7, volume: 0.48, note: [{ t0: 0, durata: 0.7, freq: 293.66, volume: 1 }] },
  },
];

export const SUONO_PREDEFINITO = "g4-selezione";

const cartellaSuoni = (): string => join(datiDir(), "suoni");
export const fileSuono = (s: Suono): string => join(cartellaSuoni(), `${s.id}.wav`);
export const fileAttuale = (): string => join(datiDir(), "talos.wav");

export function wav(campioni: Float64Array, rate: number): Buffer {
  const b = Buffer.alloc(44 + campioni.length * 2);
  b.write("RIFF", 0, "ascii");
  b.writeUInt32LE(36 + campioni.length * 2, 4);
  b.write("WAVEfmt ", 8, "ascii");
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24);
  b.writeUInt32LE(rate * 2, 28);
  b.writeUInt16LE(2, 32);
  b.writeUInt16LE(16, 34);
  b.write("data", 36, "ascii");
  b.writeUInt32LE(campioni.length * 2, 40);
  for (let i = 0; i < campioni.length; i++) {
    b.writeInt16LE(Math.round(Math.max(-1, Math.min(1, campioni[i])) * 32000), 44 + i * 2);
  }
  return b;
}

export function sintetizzaMarimba(m: NonNullable<Suono["marimba"]>, rate = 44100): Buffer {
  const n = Math.floor(rate * m.durata);
  const c = new Float64Array(n);
  for (const k of m.note) {
    const i0 = Math.floor(k.t0 * rate);
    const len = Math.floor(k.durata * rate);
    for (let j = 0; j < len && i0 + j < n; j++) {
      const x = j / len;
      const t = j / rate;
      const a = Math.min(1, j / 90) * Math.min(1, (1 - x) * 12);
      const ff = 2 * Math.PI * k.freq * t;
      c[i0 + j] += a * k.volume * (Math.exp(-t * 6) * Math.sin(ff) + 0.18 * Math.exp(-t * 30) * Math.sin(3.93 * ff) + 0.06 * Math.exp(-t * 60) * Math.sin(9.2 * ff));
    }
  }
  for (let i = 0; i < n; i++) c[i] *= m.volume;
  return wav(c, rate);
}

export function preparaSuoni(): Suono[] {
  mkdirSync(cartellaSuoni(), { recursive: true });
  const pronti: Suono[] = [];
  for (const s of SUONI) {
    const f = fileSuono(s);
    try {
      if (!existsSync(f)) {
        if (s.marimba) writeFileSync(f, sintetizzaMarimba(s.marimba));
        else if (s.sorgente && existsSync(s.sorgente())) copyFileSync(s.sorgente(), f);
      }
      if (existsSync(f)) pronti.push(s);
    } catch { }
  }
  return pronti;
}

export function usaSuono(s: Suono): void {
  preparaSuoni();
  copyFileSync(fileSuono(s), fileAttuale());
  cambiaImpostazioni({ suonoId: s.id, suonoNome: undefined });
}

export const nomeSuono = (s: Suono): string => tr(s.nome, s.nomeEn);
export const infoSuono = (s: Suono): string => tr(s.info, s.infoEn);

export function suonoAttuale(imp: Impostazioni): Suono | undefined {
  return SUONI.find((s) => s.id === imp.suonoId) ?? SUONI.find((s) => s.nome === imp.suonoNome);
}

export function garantisciSuono(): void {
  if (existsSync(fileAttuale())) return;
  const s = SUONI.find((x) => x.id === SUONO_PREDEFINITO);
  try {
    if (s && preparaSuoni().includes(s)) usaSuono(s);
  } catch { }
}

export function ascolta(file: string): void {
  if (process.env.TALOS_NOTIFICA_MUTO) return;
  const p = spawn(POWERSHELL, ["-NoProfile", "-WindowStyle", "Hidden", "-Command", "(New-Object System.Media.SoundPlayer $env:TALOS_WAV).PlaySync()"], {
    env: { ...process.env, TALOS_WAV: file },
    windowsHide: true,
    stdio: "ignore",
  });
  p.on("error", () => {});
  p.unref();
}
