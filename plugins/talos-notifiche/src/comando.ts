import { ANIMAZIONI, DURATE, cambiaImpostazioni, leggiImpostazioni } from "./impostazioni.ts";
import type { Impostazioni } from "./impostazioni.ts";
import { tr } from "./lingua.ts";
import { mostraRiquadro, titolo, ultimoEvento } from "./riquadro.ts";
import { ascolta, fileSuono, infoSuono, nomeSuono, preparaSuoni, suonoAttuale, usaSuono } from "./suoni.ts";
import type { TalosContext } from "./talos-api.ts";
import { temaAttivo } from "./temi.ts";

const SPUNTA = "\u2713 ";
const VUOTO = "  ";

export function nomeAnimazione(id: string): string {
  if (id === "destra") return tr("Scorre a destra", "Slides to the right");
  if (id === "basso") return tr("Scorre in basso", "Slides down");
  if (id === "dissolvenza") return tr("Dissolvenza", "Fade");
  if (id === "nessuna") return tr("Nessuna", "No animation");
  return id;
}

export function animazioneAttuale(imp: Impostazioni): string {
  return imp.entrata === imp.uscita ? nomeAnimazione(imp.entrata) : tr("mista", "mixed");
}

const statoAttive = (imp: Impostazioni): string => (imp.attive ? tr("accese", "on") : tr("spente", "off"));

function statoSuono(imp: Impostazioni): string {
  if (!imp.suono) return tr("muto", "muted");
  const s = suonoAttuale(imp);
  return s ? nomeSuono(s) : tr("attivo", "active");
}

export function aiuto(): string {
  return [
    tr("/notifiche              menu delle impostazioni", "/notifiche              settings menu"),
    tr("/notifiche stato        stato delle notifiche", "/notifiche stato        state of the notifications"),
    tr("/notifiche prova        manda una notifica di prova", "/notifiche prova        sends a test notification"),
    tr("/notifiche on | off     accende o spegne le notifiche", "/notifiche on | off     turns the notifications on or off"),
    "/notifiche suono on | off",
    tr("/notifiche durata N     secondi sullo schermo (2-60)", "/notifiche durata N     seconds on the screen (2-60)"),
    tr("/notifiche animazione X {list}", "/notifiche animazione X {list}", { list: ANIMAZIONI.join(" | ") }),
  ].join("\n");
}

export function stato(): string {
  const imp = leggiImpostazioni();
  return [
    tr("Notifiche: {state}", "Notifications: {state}", { state: statoAttive(imp) }),
    tr("Suono: {sound}", "Sound: {sound}", { sound: statoSuono(imp) }),
    tr("Durata: {n} s", "Duration: {n} s", { n: imp.secondi }),
    tr("Animazione: {name}", "Animation: {name}", { name: animazioneAttuale(imp) }),
    tr("Tema: {theme} (segue /theme)", "Theme: {theme} (follows /theme)", { theme: temaAttivo() }),
    tr("Ultimo evento: {event}", "Last event: {event}", { event: ultimoEvento() || tr("nessuno", "none") }),
    "",
    aiuto(),
  ].join("\n");
}

function prova(ctx: TalosContext, sessionId: string): string {
  if (!leggiImpostazioni().attive) return tr("Le notifiche sono spente. Accendile, poi riprova.", "The notifications are off. Turn them on, then try again.");
  mostraRiquadro({ titolo: titolo("fine"), corpo: tr("Notifica di prova di /notifiche.", "Test notification from /notifiche."), cwd: ctx.cwd, sessionId });
  return tr("Notifica di prova inviata: guarda in basso a destra.", "Test notification sent: look at the bottom right.");
}

async function scegli(ctx: TalosContext, intestazione: string, voci: string[]): Promise<number | undefined> {
  const r: unknown = await ctx.ui.select(intestazione, voci.map((label, value) => ({ label, value })));
  if (typeof r === "number" && Number.isInteger(r) && r >= 0 && r < voci.length) return r;
  if (typeof r === "string") {
    const i = voci.indexOf(r);
    return i >= 0 ? i : undefined;
  }
  return undefined;
}

async function menuSuoni(ctx: TalosContext): Promise<void> {
  for (;;) {
    const imp = leggiImpostazioni();
    const attuale = suonoAttuale(imp);
    const suoni = preparaSuoni();
    const voci = [
      imp.suono ? tr("Suono muto", "Mute the sound") : tr("Suono acceso", "Turn the sound on"),
      ...suoni.map((s) => `${imp.suono && attuale?.id === s.id ? SPUNTA : VUOTO}${nomeSuono(s)} \u00b7 ${infoSuono(s)}`),
    ];
    const scelta = await scegli(ctx, tr("Suono delle notifiche \u00b7 Invio ascolta e sceglie \u00b7 Esc indietro", "Notification sound \u00b7 Enter plays and selects \u00b7 Esc back"), voci);
    if (scelta === undefined) return;
    if (scelta === 0) {
      cambiaImpostazioni({ suono: !imp.suono });
      continue;
    }
    const s = suoni[scelta - 1];
    if (!s) return;
    usaSuono(s);
    cambiaImpostazioni({ suono: true });
    ascolta(fileSuono(s));
  }
}

async function menuAnimazione(ctx: TalosContext, sessionId: string): Promise<void> {
  for (;;) {
    const imp = leggiImpostazioni();
    const voci = ANIMAZIONI.map((id) => `${imp.entrata === id && imp.uscita === id ? SPUNTA : VUOTO}${nomeAnimazione(id)}`);
    const scelta = await scegli(ctx, tr("Animazione del riquadro (entrata e uscita) \u00b7 Invio sceglie e mostra l'anteprima \u00b7 Esc indietro", "Box animation (entry and exit) \u00b7 Enter selects and shows a preview \u00b7 Esc back"), voci);
    if (scelta === undefined) return;
    const id = ANIMAZIONI[scelta];
    if (!id) return;
    cambiaImpostazioni({ entrata: id, uscita: id });
    if (imp.attive) {
      mostraRiquadro({ titolo: titolo("fine"), corpo: tr("Anteprima: {name}.", "Preview: {name}.", { name: nomeAnimazione(id).toLowerCase() }), cwd: ctx.cwd, sessionId });
    }
  }
}

function riepilogo(imp: Impostazioni): string {
  return tr("Notifiche {state} \u00b7 suono {sound} \u00b7 {n} s \u00b7 animazione {name}", "Notifications {state} \u00b7 sound {sound} \u00b7 {n} s \u00b7 animation {name}", {
    state: statoAttive(imp), sound: statoSuono(imp), n: imp.secondi, name: animazioneAttuale(imp).toLowerCase(),
  });
}

async function menu(ctx: TalosContext, sessionId: string): Promise<string> {
  let esito = "";
  for (;;) {
    const imp = leggiImpostazioni();
    const voci = [
      tr("Notifiche: {state}", "Notifications: {state}", { state: statoAttive(imp) }),
      tr("Suono: {sound}", "Sound: {sound}", { sound: statoSuono(imp) }),
      tr("Durata: {n} s", "Duration: {n} s", { n: imp.secondi }),
      tr("Animazione: {name}", "Animation: {name}", { name: animazioneAttuale(imp) }),
      tr("Notifica di prova", "Test notification"),
      tr("Chiudi", "Close"),
    ];
    const scelta = await scegli(ctx, tr("Notifiche di Talos \u00b7 tema {theme}", "Talos notifications \u00b7 theme {theme}", { theme: temaAttivo() }), voci);
    if (scelta === undefined || scelta === 5) break;
    if (scelta === 0) cambiaImpostazioni({ attive: !imp.attive });
    else if (scelta === 1) await menuSuoni(ctx);
    else if (scelta === 2) {
      const durate = DURATE.map((n) => `${n === imp.secondi ? SPUNTA : VUOTO}${n} s`);
      const d = await scegli(ctx, tr("Durata sullo schermo", "Time on the screen"), durate);
      if (d !== undefined) cambiaImpostazioni({ secondi: DURATE[d] ?? imp.secondi });
    } else if (scelta === 3) await menuAnimazione(ctx, sessionId);
    else if (scelta === 4) esito = prova(ctx, sessionId);
  }
  return [esito, riepilogo(leggiImpostazioni())].filter(Boolean).join("\n");
}

export async function esegui(args: string, ctx: TalosContext, sessionId = ""): Promise<string> {
  const [cmd, val] = String(args ?? "").trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (process.platform !== "win32" && cmd !== "aiuto" && cmd !== "help") {
    return tr("Le notifiche desktop di Talos funzionano solo su Windows.", "Talos desktop notifications work only on Windows.");
  }
  switch (cmd) {
    case undefined:
    case "menu":
    case "suoni":
      if (!ctx.hasUI) return stato();
      if (cmd === "suoni") {
        await menuSuoni(ctx);
        return tr("Suono: {sound}", "Sound: {sound}", { sound: statoSuono(leggiImpostazioni()) });
      }
      return menu(ctx, sessionId);
    case "stato":
      return stato();
    case "aiuto":
    case "help":
      return aiuto();
    case "prova":
      return prova(ctx, sessionId);
    case "on":
    case "off":
      cambiaImpostazioni({ attive: cmd === "on" });
      return cmd === "on"
        ? tr("Notifiche accese.", "Notifications on.")
        : tr("Notifiche spente. Usa /notifiche on per riaccenderle.", "Notifications off. Use /notifiche on to turn them on again.");
    case "suono":
      if (val !== "on" && val !== "off") return tr("Usa: /notifiche suono on | off", "Use: /notifiche suono on | off");
      cambiaImpostazioni({ suono: val === "on" });
      return val === "on" ? tr("Suono acceso.", "Sound on.") : tr("Suono spento: il riquadro appare senza suono.", "Sound off: the box appears without sound.");
    case "animazione": {
      const id = ANIMAZIONI.find((x) => x === val);
      if (!id) return tr("Usa: /notifiche animazione {list}", "Use: /notifiche animazione {list}", { list: ANIMAZIONI.join(" | ") });
      cambiaImpostazioni({ entrata: id, uscita: id });
      return tr("Animazione: {name}", "Animation: {name}", { name: nomeAnimazione(id) }) + ".";
    }
    case "durata": {
      const n = Number(val);
      if (!Number.isInteger(n) || n < 2 || n > 60) return tr("Usa: /notifiche durata N, con N intero da 2 a 60.", "Use: /notifiche durata N, with N an integer from 2 to 60.");
      cambiaImpostazioni({ secondi: n });
      return tr("Durata: {n} s", "Duration: {n} s", { n }) + ".";
    }
    default:
      return `${tr("Opzione sconosciuta: {option}", "Unknown option: {option}", { option: cmd })}\n\n${aiuto()}`;
  }
}
