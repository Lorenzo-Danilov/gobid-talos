import { existsSync, readdirSync } from "node:fs";
import { basename, join } from "node:path";
import type { TalosPermMode } from "../core/config.js";
import { tr } from "./i18n.js";
import { permModeLabel } from "./perm-mode.js";
import type { SetupAccess } from "./setup-access.js";
import type { SetupLine, SetupOption, SetupView } from "./setup-screen.js";
import type { ThemePickerEntry } from "./theme-picker-screen.js";
import type { ThemeSpec } from "./theme.js";

export type SetupStepId = "theme" | "model" | "permissions" | "ready";
export const SETUP_STEPS: readonly SetupStepId[] = ["theme", "model", "permissions", "ready"];

const QUICK_THEMES: readonly string[] = ["auto", "gobidgroup-white", "gobidgroup-dark"];
const CORE_MODES: readonly TalosPermMode[] = ["normal", "acceptEdits", "plan"];

export interface ProjectFacts {
  readonly name: string;
  readonly empty: boolean;
  readonly git: boolean;
}

export interface Starter {
  readonly key: string;
  readonly label: string;
  readonly detail: string;
  readonly prompt: string;
}

export function projectFacts(cwd: string): ProjectFacts {
  let empty = false;
  try { empty = !readdirSync(cwd).some(name => !name.startsWith(".")); } catch { empty = false; }
  return { name: basename(cwd) || cwd, empty, git: existsSync(join(cwd, ".git")) };
}

export function setupStarters(project: ProjectFacts): readonly Starter[] {
  if (project.empty) return [
    { key: "create", label: tr("Crea un nuovo progetto", "Create a new project"), detail: tr("La cartella è vuota: partiamo da un'idea", "The folder is empty: let's start from an idea"),
      prompt: tr("Voglio creare un nuovo progetto in questa cartella. Chiedimi cosa ti serve sapere, poi proponi come partire.", "I want to create a new project in this folder. Ask me what you need to know, then suggest how to start.") },
  ];
  return [
    { key: "explain", label: tr("Spiegami questo progetto", "Explain this project"), detail: tr("Cosa fa, com'è organizzato, da dove partire", "What it does, how it is organised, where to start"),
      prompt: tr("Spiegami questo progetto: cosa fa, com'è organizzato e da quali file conviene partire.", "Explain this project: what it does, how it is organised and which files to start from.") },
    { key: "bugs", label: tr("Cerca errori nel codice", "Look for bugs in the code"), detail: tr("Solo un elenco, senza modificare nulla", "Just a list, without changing anything"),
      prompt: tr("Cerca errori nel codice di questo progetto e dimmi quali correggere per primi, senza modificare nulla.", "Look for bugs in this project and tell me which ones to fix first, without changing anything.") },
    ...(project.git ? [{ key: "changes", label: tr("Controlla le mie ultime modifiche", "Review my latest changes"), detail: tr("Quelle non ancora in un commit", "The ones not committed yet"),
      prompt: tr("Controlla le modifiche git non ancora salvate in un commit e dimmi se c'è qualcosa da sistemare.", "Review the uncommitted git changes and tell me if anything needs fixing.") }] : []),
  ];
}

function steps(id: SetupStepId): SetupView["steps"] {
  return { index: SETUP_STEPS.indexOf(id), labels: [tr("Aspetto", "Look"), tr("Modello", "Model"), tr("Permessi", "Permissions"), tr("Pronto", "Ready")] };
}

const back = () => ({ canGoBack: true, escapeLabel: tr("indietro", "back") });

export function themeStep(input: { readonly spec: ThemeSpec; readonly entries: readonly ThemePickerEntry[]; readonly current: string }): SetupView {
  const quick = input.entries.filter(entry => QUICK_THEMES.includes(entry.key) || entry.key === input.current)
    .sort((a, b) => Number(QUICK_THEMES.includes(b.key)) - Number(QUICK_THEMES.includes(a.key)));
  return {
    spec: input.spec, steps: steps("theme"), aside: "chat", canGoBack: false, escapeLabel: tr("più tardi", "later"),
    title: tr("Scegli l'aspetto", "Choose the look"),
    text: [{ text: tr("Lo vedi cambiare mentre scorri. Potrai rifarlo quando vuoi con /theme.", "It changes as you move. You can change it any time with /theme."), tone: "muted" }],
    options: [
      ...quick.map((entry): SetupOption => ({ key: entry.key, label: entry.label, detail: entry.detail, spec: entry.spec,
        ...(entry.key === input.current ? { badge: { text: tr("in uso", "in use"), tone: "success" } }
          : entry.auto ? { badge: { text: tr("consigliato", "recommended"), tone: "accent" } } : {}) })),
      { key: "more", label: tr("Altri temi…", "More themes…"), detail: tr("Lime, Acqua, Rose, Copper e altri", "Lime, Acqua, Rose, Copper and others") },
    ],
  };
}

export function modelStep(input: { readonly spec: ThemeSpec; readonly model: string; readonly ready: boolean; readonly expanded: boolean;
  readonly access: readonly SetupAccess[]; readonly notice?: SetupLine }): SetupView {
  const accounts = input.access.map((item): SetupOption => ({ key: "access:" + item.id, label: item.label, detail: item.detail,
    ...(item.connected ? { badge: { text: "✓ " + tr("collegato", "connected"), tone: "success" } }
      : item.expired ? { badge: { text: tr("da rinnovare", "renew sign-in"), tone: "warning" } } : {}) }));
  return {
    spec: input.spec, steps: steps("model"), aside: "scene", ...back(), ...(input.notice ? { notice: input.notice } : {}),
    title: input.ready ? tr("Il modello è pronto", "Your model is ready") : tr("Collega un modello", "Connect a model"),
    text: [{ tone: "muted", text: input.ready ? tr("Puoi continuare subito o sceglierne un altro. Dalla chat si cambia con /model.", "You can continue now or choose another one. Change it from the chat with /model.")
      : tr("È l'intelligenza che legge e scrive il codice. Scegli l'accesso che hai già.", "It is the intelligence that reads and writes code. Pick the access you already have.") }],
    options: input.ready ? [
      { key: "continue", label: tr("Continua con {model}", "Continue with {model}", { model: input.model.split("/").slice(1).join("/") || input.model }),
        detail: input.model, badge: { text: "✓ " + tr("pronto", "ready"), tone: "success" } },
      { key: "change", label: tr("Scegli un altro modello", "Choose another model"), detail: tr("Tra quelli dei tuoi account", "From your connected accounts") },
      ...(input.expanded ? accounts : [{ key: "more", label: tr("Collega un altro account…", "Connect another account…"), detail: "Claude, ChatGPT, Gemini, OpenRouter, API" }]),
    ] : [...accounts, { key: "skip", label: tr("Lo faccio dopo", "I'll do it later"), detail: tr("Talos non può rispondere finché non lo colleghi", "Talos cannot answer until you connect one") }],
  };
}

export function permissionStep(input: { readonly spec: ThemeSpec; readonly cwd: string; readonly mode: TalosPermMode }): SetupView {
  const texts: Partial<Record<TalosPermMode, readonly [string, string]>> = {
    normal: [tr("Chiedi sempre prima", "Always ask first"), tr("Conferma ogni modifica e ogni comando", "Confirm every edit and every command")],
    acceptEdits: [tr("Modifica i file da solo", "Edit files on its own"), tr("Chiede solo prima di eseguire comandi", "Asks only before running commands")],
    plan: [tr("Solo analisi e proposte", "Analysis and proposals only"), tr("Legge e pianifica, non modifica nulla", "Reads and plans, changes nothing")],
  };
  const modes = CORE_MODES.includes(input.mode) ? CORE_MODES : [input.mode, ...CORE_MODES];
  return {
    spec: input.spec, steps: steps("permissions"), aside: "scene", ...back(),
    title: tr("Quanta libertà dai a Talos?", "How much freedom does Talos get?"),
    text: [
      { text: tr("Lavorerà nella cartella {path}", "It will work in the folder {path}", { path: input.cwd }), tone: "muted" },
      { text: tr("Puoi cambiare in ogni momento con Shift+Tab.", "You can change this any time with Shift+Tab."), tone: "muted" },
    ],
    options: modes.map((mode): SetupOption => ({ key: mode, label: texts[mode]?.[0] ?? tr("Mantieni: {mode}", "Keep: {mode}", { mode: permModeLabel(mode) }),
      detail: texts[mode]?.[1] ?? tr("È la scelta attuale", "This is the current choice"),
      ...(mode === "normal" ? { badge: { text: tr("consigliato", "recommended"), tone: "accent" } } : {}) })),
  };
}

export function readyStep(input: { readonly spec: ThemeSpec; readonly theme: string; readonly model: string; readonly ready: boolean;
  readonly mode: string; readonly project: ProjectFacts; readonly notice?: SetupLine }): SetupView {
  const summary = [input.theme, ...(input.ready ? [input.model] : []), input.mode].map((text): SetupLine => ({ text: "✓ " + text, tone: "success" }));
  return {
    spec: input.spec, steps: steps("ready"), aside: "scene", ...back(), ...(input.notice ? { notice: input.notice } : {}),
    title: input.ready ? tr("Tutto pronto. Da dove cominciamo?", "All set. Where do we start?") : tr("Manca solo il modello", "Only the model is missing"),
    text: [...summary, ...(input.ready
      ? [{ text: tr("La richiesta scelta viene scritta nella chat: la rileggi e la invii tu.", "The request you pick is written in the chat: you review it and send it."), tone: "muted" as const }]
      : [{ text: tr("Senza un modello Talos non può rispondere. Questa guida tornerà al prossimo avvio.", "Without a model Talos cannot answer. This guide will return at the next start."), tone: "warning" as const }])],
    options: input.ready ? [
      ...setupStarters(input.project).map((item): SetupOption => ({ key: "start:" + item.key, label: item.label, detail: item.detail })),
      { key: "chat", label: tr("Apri la chat vuota", "Open an empty chat"), detail: tr("Scrivo io la prima richiesta", "I'll write the first request") },
    ] : [
      { key: "model", label: tr("Collega un modello adesso", "Connect a model now"), detail: tr("Torna al passo precedente", "Go back to that step") },
      { key: "chat", label: tr("Apri comunque la chat", "Open the chat anyway"), detail: tr("Potrai collegarlo con /login", "You can connect one with /login") },
    ],
  };
}
