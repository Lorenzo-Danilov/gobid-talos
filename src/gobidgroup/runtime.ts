import { sanitizeText } from "../core/text-sanitize.js";
import { GobidGroupPlanStore } from "./plan-store.js";
import type { VisionLike } from "./long-term-context.js";

export type GobidGroupMode = "off" | "sticky";
export type GobidGroupPromptMode = "one-shot" | "sticky";
export type GobidGroupTaskStatus = "pending" | "running" | "completed" | "failed" | "suspended";

export interface GobidGroupTask {
  readonly id: string;
  readonly bit: number;
  readonly mask: string;
  readonly title: string;
  readonly status: GobidGroupTaskStatus;
  readonly tokens?: number;
  readonly ms?: number;
  readonly notes?: readonly string[];
  readonly skills?: readonly string[];
  readonly weight?: number;
  readonly files?: readonly string[];
  readonly evidence?: readonly string[];
  readonly compact?: boolean;
}

export interface GobidGroupCastle {
  readonly slug: string;
  readonly title: string;
  readonly maskTarget: string;
  readonly tasks: readonly GobidGroupTask[];
  readonly notes?: readonly string[];
  readonly skills?: readonly string[];
  readonly after?: string;
}

export interface GobidGroupKingdom {
  readonly castles: readonly GobidGroupCastle[];
}

export interface GobidGroupState {
  readonly mode: GobidGroupMode;
  readonly goal: string | null;
  readonly kingdom: GobidGroupKingdom;
  readonly vision?: VisionLike | null;
}

export interface PreparedGobidGroupInput {
  readonly active: boolean;
  readonly input: string;
}

export type GobidGroupCommandResult =
  | { readonly kind: "status"; readonly message: string }
  | { readonly kind: "input"; readonly message: string; readonly input: string };

export const GOBIDGROUP_SYSTEM_BLOCK = `# Lista delle attivita
Comunica in italiano naturale, con spiegazioni chiare e Markdown leggibile.
Descrivi il lavoro con una to-do list: attivita, gruppi, dipendenze e stati
da fare, in corso, completata o fallita. I riepiloghi della memoria sono solo
contesto interno: all'utente mostra le attivita e i risultati pertinenti.
Per lavori con piu passi usa gobidgroup_plan: un piano contiene gruppi di attivita,
ogni gruppo contiene attivita con stato, dipendenze e prove di verifica.
Aggiorna gli stati con gobidgroup_mark; completa solo dopo le verifiche.
Usa gobidgroup_note per decisioni e blocchi e recall per recuperare il passato.
Per lavori indipendenti valuta collaboratori tramite gli strumenti del team.
Per domande o richieste semplici non creare un piano inutile.`;

const MAX_GOAL_CHARS = 240;

export interface GobidGroupVerdict {
  readonly ok: boolean;
  readonly total: number;
  readonly done: number;
  readonly pending: readonly string[];
  readonly failed: readonly string[];
}

export function validateKingdom(state: GobidGroupState): GobidGroupVerdict {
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

export function buildValidationSteer(v: GobidGroupVerdict): string {
  return `[GOBIDGROUP_VALIDAZIONE]
INDICE
1 = piano
2 = aperto

DEFINIZIONI
@stato[piano]: completate=${v.done}/${v.total}
@aperto[attivita]: ${v.pending.join(", ")} NON completate

RELAZIONI
@R: @aperto[attivita] -> @stato[piano]  [ il piano NON valida finché restano attivita da completare ]

OUTPUT: completa le attivita non completate facendo il lavoro reale e segnandole con gobidgroup_mark (status completed). Se una e' davvero impossibile, marcala failed indicando il motivo. Non concludere finché non sono tutte risolte.`;
}

export function createGobidGroupState(): GobidGroupState {
  return { mode: "off", goal: null, kingdom: { castles: [] } };
}

export function createGobidGroupGoal(state: GobidGroupState, goal: string): GobidGroupState {
  const title = oneLine(goal).slice(0, MAX_GOAL_CHARS) || "obiettivo";
  return { ...state, goal: title, kingdom: { castles: [] } };
}

export function setGobidGroupMode(state: GobidGroupState, mode: GobidGroupMode): GobidGroupState {
  return { ...state, mode };
}

export function setGobidGroupVision(state: GobidGroupState, vision: VisionLike | null): GobidGroupState {
  return { ...state, vision };
}

export function wrapGobidGroupPrompt(
  _state: GobidGroupState,
  userText: string,
  _mode: GobidGroupPromptMode,
): string {
  return userText;
}

export class GobidGroupRuntime {
  private stateValue: GobidGroupState;
  private customPlan = false;

  constructor(_cwd: string, initialMode: GobidGroupMode = "off") {
    this.stateValue = setGobidGroupMode(createGobidGroupState(), initialMode);
  }

  state(): GobidGroupState {
    return this.stateValue;
  }

  hasCustomPlan(): boolean {
    return this.customPlan;
  }

  loadPlan(sessionDir: string, sessionId: string): boolean {
    const planned = GobidGroupPlanStore.open(sessionDir, sessionId).castles();
    if (!planned.length) {
      this.customPlan = false;
      return false;
    }
    const castles: GobidGroupCastle[] = planned.map((c) => ({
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
    GobidGroupPlanStore.open(sessionDir, sessionId).clear();
    this.customPlan = false;
  }

  handleCommand(args: string): GobidGroupCommandResult {
    const value = args.trim();
    if (!value || value === "on") {
      this.stateValue = setGobidGroupMode(this.stateValue, "sticky");
      return { kind: "status", message: "gobidgroup sticky attivo" };
    }
    if (value === "off") {
      this.stateValue = createGobidGroupState();
      return { kind: "status", message: "gobidgroup spento; piano svuotato" };
    }
    if (value === "clear") {
      this.stateValue = setGobidGroupMode(createGobidGroupState(), this.stateValue.mode);
      return { kind: "status", message: "Lista delle attività svuotata" };
    }
    if (value === "status") {
      return { kind: "status", message: this.stateValue.mode === "sticky" ? "gobidgroup sticky attivo" : "gobidgroup non sticky" };
    }

    this.stateValue = createGobidGroupGoal(this.stateValue, value);
    return {
      kind: "input",
      message: "goal gobidgroup one-shot creato",
      input: this.wrap(value, "one-shot"),
    };
  }

  prepareUserInput(userText: string): PreparedGobidGroupInput {
    if (this.stateValue.mode !== "sticky") return { active: false, input: userText };
    this.stateValue = createGobidGroupGoal(this.stateValue, userText);
    return { active: true, input: this.wrap(userText, "sticky") };
  }

  private wrap(userText: string, mode: GobidGroupPromptMode): string {
    return wrapGobidGroupPrompt(this.stateValue, userText, mode);
  }
}

function oneLine(value: string): string {
  return sanitizeText(value).replace(/\s+/g, " ").trim();
}

function hexMask(value: number): string {
  return `0x${value.toString(16).padStart(4, "0")}`;
}
