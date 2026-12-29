import { DanilovPlanStore } from "./plan-store.js";
import type { VisionLike } from "./long-term-context.js";
import { sanitizedLine } from "../core/text.js";

export type DanilovMode = "off" | "sticky";
export type DanilovPromptMode = "one-shot" | "sticky";
export type DanilovTaskStatus = "pending" | "running" | "completed" | "failed" | "suspended";

export interface DanilovTask {
  readonly id: string;
  readonly bit: number;
  readonly mask: string;
  readonly title: string;
  readonly status: DanilovTaskStatus;
  readonly tokens?: number;
  readonly ms?: number;
  readonly notes?: readonly string[];
  readonly skills?: readonly string[];
  readonly weight?: number;
  readonly files?: readonly string[];
  readonly evidence?: readonly string[];
  readonly compact?: boolean;
}

export interface DanilovCastle {
  readonly slug: string;
  readonly title: string;
  readonly maskTarget: string;
  readonly tasks: readonly DanilovTask[];
  readonly notes?: readonly string[];
  readonly skills?: readonly string[];
  readonly after?: string;
}

export interface DanilovKingdom {
  readonly castles: readonly DanilovCastle[];
}

export interface DanilovState {
  readonly mode: DanilovMode;
  readonly goal: string | null;
  readonly kingdom: DanilovKingdom;
  readonly vision?: VisionLike | null;
}

export interface PreparedDanilovInput {
  readonly active: boolean;
  readonly input: string;
}

export type DanilovCommandResult =
  | { readonly kind: "status"; readonly message: string }
  | { readonly kind: "input"; readonly message: string; readonly input: string };

export const DANILOV_SYSTEM_BLOCK = `# Lista delle attivita
Comunica in italiano naturale, con spiegazioni chiare e Markdown leggibile.
Descrivi il lavoro con una to-do list: attivita, gruppi, dipendenze e stati
da fare, in corso, completata o fallita. I riepiloghi della memoria sono solo
contesto interno: all'utente mostra le attivita e i risultati pertinenti.
Per lavori con piu passi usa danilov_plan: un piano contiene gruppi di attivita,
ogni gruppo contiene attivita con stato, dipendenze e prove di verifica.
Aggiorna gli stati con danilov_mark; completa solo dopo le verifiche.
Usa danilov_note per decisioni e blocchi e recall per recuperare il passato.
Per lavori indipendenti valuta collaboratori tramite gli strumenti del team.
Per domande o richieste semplici non creare un piano inutile.`;

const MAX_GOAL_CHARS = 240;

export interface DanilovVerdict {
  readonly ok: boolean;
  readonly total: number;
  readonly done: number;
  readonly pending: readonly string[];
  readonly failed: readonly string[];
}

export function validateKingdom(state: DanilovState): DanilovVerdict {
  const castles = state.kingdom.castles;
  const multi = castles.length > 1;
  let total = 0;
  let done = 0;
  const pending: string[] = [];
  const failed: string[] = [];
  for (const c of castles) {
    for (const t of c.tasks) {
      total += 1;
      const id = multi ? `${c.slug}/${t.id}` : t.id;
      if (t.status === "completed") done += 1;
      else if (t.status === "failed") failed.push(id);
      else pending.push(id);
    }
  }
  return { ok: total > 0 && done === total, total, done, pending, failed };
}

export function buildValidationSteer(v: DanilovVerdict): string {
  return `[DANILOV_VALIDAZIONE]
INDICE
1 = piano
2 = aperto

DEFINIZIONI
@stato[piano]: completate=${v.done}/${v.total}
@aperto[attivita]: ${v.pending.join(", ")} NON completate

RELAZIONI
@R: @aperto[attivita] -> @stato[piano]  [ il piano NON valida finché restano attivita da completare ]

OUTPUT: completa le attivita non completate facendo il lavoro reale e segnandole con danilov_mark (status completed). Se una e' davvero impossibile, marcala failed indicando il motivo. Non concludere finché non sono tutte risolte.`;
}

export function createDanilovState(): DanilovState {
  return { mode: "off", goal: null, kingdom: { castles: [] } };
}

export function createDanilovGoal(state: DanilovState, goal: string): DanilovState {
  const title = sanitizedLine(goal).slice(0, MAX_GOAL_CHARS) || "obiettivo";
  return { ...state, goal: title, kingdom: { castles: [] } };
}

export function setDanilovMode(state: DanilovState, mode: DanilovMode): DanilovState {
  return { ...state, mode };
}

export function setDanilovVision(state: DanilovState, vision: VisionLike | null): DanilovState {
  return { ...state, vision };
}

export function wrapDanilovPrompt(
  _state: DanilovState,
  userText: string,
  _mode: DanilovPromptMode,
): string {
  return userText;
}

export class DanilovRuntime {
  private stateValue: DanilovState;
  private customPlan = false;

  constructor(_cwd: string, initialMode: DanilovMode = "off") {
    this.stateValue = setDanilovMode(createDanilovState(), initialMode);
  }

  state(): DanilovState {
    return this.stateValue;
  }

  hasCustomPlan(): boolean {
    return this.customPlan;
  }

  loadPlan(sessionDir: string, sessionId: string): boolean {
    const planned = DanilovPlanStore.open(sessionDir, sessionId).castles();
    if (!planned.length) {
      this.customPlan = false;
      return false;
    }
    const castles: DanilovCastle[] = planned.map((c) => ({
      slug: c.slug,
      title: c.title,
      maskTarget: c.maskTarget,
      tasks: c.tasks.map((t) => ({
        id: t.id, bit: t.bit, mask: t.mask, title: t.title, status: t.status,
        ...(t.tokens !== undefined ? { tokens: t.tokens } : {}),
        ...(t.ms !== undefined ? { ms: t.ms } : {}),
        ...(t.notes ? { notes: t.notes } : {}),
        ...(t.skills ? { skills: t.skills } : {}),
        ...(t.weight ? { weight: t.weight } : {}),
        ...(t.files ? { files: t.files } : {}),
        ...(t.evidence ? { evidence: t.evidence } : {}),
        ...(t.compact ? { compact: true } : {}),
      })),
      ...(c.notes ? { notes: c.notes } : {}),
      ...(c.skills ? { skills: c.skills } : {}),
      ...(c.after ? { after: c.after } : {}),
    }));
    this.stateValue = {
      ...this.stateValue,
      goal: this.stateValue.goal ?? castles[0]?.title ?? null,
      kingdom: { castles },
    };
    this.customPlan = true;
    return true;
  }

  resetPlan(sessionDir: string, sessionId: string): void {
    DanilovPlanStore.open(sessionDir, sessionId).clear();
    this.customPlan = false;
    this.stateValue = { ...this.stateValue, kingdom: { castles: [] } };
  }

  handleCommand(args: string): DanilovCommandResult {
    const value = args.trim();
    if (!value || value === "on") {
      this.stateValue = setDanilovMode(this.stateValue, "sticky");
      return { kind: "status", message: "danilov sticky attivo" };
    }
    if (value === "off") {
      this.stateValue = createDanilovState();
      return { kind: "status", message: "danilov spento; piano svuotato" };
    }
    if (value === "clear") {
      this.stateValue = setDanilovMode(createDanilovState(), this.stateValue.mode);
      return { kind: "status", message: "Lista delle attività svuotata" };
    }
    if (value === "status") {
      return { kind: "status", message: this.stateValue.mode === "sticky" ? "danilov sticky attivo" : "danilov non sticky" };
    }

    this.stateValue = createDanilovGoal(this.stateValue, value);
    return {
      kind: "input",
      message: "goal danilov one-shot creato",
      input: this.wrap(value, "one-shot"),
    };
  }

  prepareUserInput(userText: string): PreparedDanilovInput {
    if (this.stateValue.mode !== "sticky") return { active: false, input: userText };
    this.stateValue = createDanilovGoal(this.stateValue, userText);
    return { active: true, input: this.wrap(userText, "sticky") };
  }

  private wrap(userText: string, mode: DanilovPromptMode): string {
    return wrapDanilovPrompt(this.stateValue, userText, mode);
  }
}
