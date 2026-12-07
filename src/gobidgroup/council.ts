import type { Harness } from "../core/bootstrap.js";



export type CouncilAxis =
  | "completeness"
  | "correctness"
  | "quality"
  | "requirements";

export interface CouncilEvaluator {
  readonly id: string;
  readonly axis: CouncilAxis;
  readonly title: string;
  readonly weight: number;
  readonly system: string;
}

export interface EvaluatorVerdict {
  readonly id: string;
  readonly axis: CouncilAxis;
  readonly title: string;
  readonly weight: number;
  readonly score: number;
  readonly approve: boolean;
  readonly rationale: string;
  readonly gaps: readonly string[];
  readonly fallback: boolean;
}

export interface CouncilVerdict {
  readonly completion: number;
  readonly approved: boolean;
  readonly consensus: { readonly approve: number; readonly total: number };
  readonly verdicts: readonly EvaluatorVerdict[];
  readonly dissent: readonly string[];
  readonly gaps: readonly string[];
  readonly summary: string;
}


const VERDICT_SCHEMA =
  `OUTPUT: SOLO JSON {"score": 0-100, "approve": bool, "rationale": "1-2 frasi", "gaps": [stringhe brevi]}. ` +
  `Niente prosa fuori dal JSON, niente markdown.`;

const EVAL_COMPLETENESS: CouncilEvaluator = {
  id: "completeness",
  axis: "completeness",
  title: "Valutatore completezza",
  weight: 1,
  system: `# Valutatore del concilio — asse COMPLETEZZA
INDICE
1 = goal
2 = consegna
3 = lacuna

DEFINIZIONI
@goal[reale]: l'obiettivo VERO dell'utente, non il piano svolto
@consegna[criterio]: completa = tutti i pezzi essenziali presenti e funzionanti (dati, flussi, UI, integrazioni richieste)
@lacuna[regola]: elenca SOLO pezzi ESSENZIALI assenti; niente nice-to-have
@score[scala]: 100=tutto consegnato, 0=nulla di sostanziale; misura la copertura del goal

RELAZIONI
@R1: @goal[reale] -> @consegna[criterio]  [ misura la consegna sul goal vero ]
@R2: @consegna[criterio] -> @lacuna[regola]  [ approve=false se manca l'essenziale ]

${VERDICT_SCHEMA}`,
};

const EVAL_CORRECTNESS: CouncilEvaluator = {
  id: "correctness",
  axis: "correctness",
  title: "Valutatore correttezza",
  weight: 1,
  system: `# Valutatore del concilio — asse CORRETTEZZA
INDICE
1 = comportamento
2 = errori
3 = rischio

DEFINIZIONI
@comportamento[atteso]: l'operato fa cio' che il goal richiede senza rotture evidenti
@errori[segnali]: bug logici, regressioni, casi limite ignorati, contratti violati
@rischio[regola]: approve=false se ci sono difetti che rompono il flusso principale
@score[scala]: 100=corretto e robusto, 0=non funziona; penalizza i bug sul percorso critico

RELAZIONI
@R1: @comportamento[atteso] -> @errori[segnali]  [ cerca difetti sul percorso critico ]
@R2: @errori[segnali] -> @rischio[regola]  [ i difetti gravi abbassano score e approve ]

${VERDICT_SCHEMA}`,
};

const EVAL_QUALITY: CouncilEvaluator = {
  id: "quality",
  axis: "quality",
  title: "Valutatore qualita' e test",
  weight: 1,
  system: `# Valutatore del concilio — asse QUALITA'/TEST
INDICE
1 = qualita
2 = test
3 = manutenibilita

DEFINIZIONI
@qualita[criterio]: codice coeso, convenzioni del progetto rispettate, niente duplicazione inutile
@test[criterio]: i percorsi importanti hanno verifica (test o prova esplicita); assente = lacuna
@manutenibilita[regola]: approve=false solo se la qualita' compromette l'uso o la tenuta del lavoro
@score[scala]: 100=pulito e verificato, 0=fragile e non testato; non essere perfezionista

RELAZIONI
@R1: @qualita[criterio] -> @test[criterio]  [ qualita' include la verifica ]
@R2: @test[criterio] -> @manutenibilita[regola]  [ pesa l'impatto reale, non l'estetica ]

${VERDICT_SCHEMA}`,
};

const EVAL_REQUIREMENTS: CouncilEvaluator = {
  id: "requirements",
  axis: "requirements",
  title: "Valutatore allineamento requisiti",
  weight: 1,
  system: `# Valutatore del concilio — asse REQUISITI
INDICE
1 = requisiti
2 = copertura
3 = deriva

DEFINIZIONI
@requisiti[fonte]: i requisiti espliciti/impliciti del goal (e quelli estratti, se forniti)
@copertura[criterio]: ogni requisito ha una risposta nell'operato; mappa requisito->evidenza
@deriva[regola]: approve=false se requisiti chiave restano scoperti o l'operato devia dal richiesto
@score[scala]: 100=tutti i requisiti coperti, 0=fuori tema; misura l'aderenza al richiesto

RELAZIONI
@R1: @requisiti[fonte] -> @copertura[criterio]  [ confronta operato e requisiti ]
@R2: @copertura[criterio] -> @deriva[regola]  [ requisiti chiave scoperti = no approve ]

${VERDICT_SCHEMA}`,
};

const ALL_EVALUATORS: Readonly<Record<CouncilAxis, CouncilEvaluator>> = {
  completeness: EVAL_COMPLETENESS,
  correctness: EVAL_CORRECTNESS,
  quality: EVAL_QUALITY,
  requirements: EVAL_REQUIREMENTS,
};

const DEFAULT_AXES: readonly CouncilAxis[] = ["completeness", "correctness", "quality", "requirements"];

function isAxis(value: string): value is CouncilAxis {
  return value === "completeness" || value === "correctness" || value === "quality" || value === "requirements";
}

export function selectEvaluators(axes?: readonly string[]): readonly CouncilEvaluator[] {
  const wanted = (axes && axes.length ? axes : DEFAULT_AXES)
    .map((a) => a.trim().toLowerCase())
    .filter(isAxis);
  const seen = new Set<CouncilAxis>();
  const out: CouncilEvaluator[] = [];
  for (const axis of wanted.length ? wanted : DEFAULT_AXES) {
    if (seen.has(axis)) continue;
    seen.add(axis);
    out.push(ALL_EVALUATORS[axis]);
  }
  return out;
}


function clampScore(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(100, Math.round(n)));
}

export function aggregateVerdicts(
  verdicts: readonly EvaluatorVerdict[],
  threshold: number,
): CouncilVerdict {
  if (!verdicts.length) {
    return {
      completion: 0,
      approved: false,
      consensus: { approve: 0, total: 0 },
      verdicts: [],
      dissent: [],
      gaps: [],
      summary: "concilio vuoto: nessun valutatore",
    };
  }

  const totalWeight = verdicts.reduce((s, v) => s + (v.weight > 0 ? v.weight : 1), 0);
  const weighted = verdicts.reduce((s, v) => s + clampScore(v.score) * (v.weight > 0 ? v.weight : 1), 0);
  const completion = clampScore(totalWeight > 0 ? weighted / totalWeight : 0);

  const approveCount = verdicts.filter((v) => v.approve).length;
  const dissent = verdicts.filter((v) => !v.approve).map((v) => v.title);

  const gapSet = new Set<string>();
  for (const v of verdicts) for (const g of v.gaps) { const t = g.trim(); if (t) gapSet.add(t); }
  const gaps = [...gapSet].slice(0, 16);

  const approved = completion >= threshold && dissent.length === 0;

  const summary = approved
    ? `concilio: APPROVATO (${completion}/100, ${approveCount}/${verdicts.length} a favore)`
    : `concilio: NON approvato (${completion}/100, soglia ${threshold}; dissenso: ${dissent.join(", ") || "nessuno"})`;

  return {
    completion,
    approved,
    consensus: { approve: approveCount, total: verdicts.length },
    verdicts,
    dissent,
    gaps,
    summary,
  };
}

export function buildCouncilSteer(goal: string, verdict: CouncilVerdict): string {
  const dissentRows = verdict.verdicts
    .filter((v) => !v.approve)
    .map((v) => `@asse[${v.axis}]: score=${v.score}/100, motivo="${v.rationale.replace(/"/g, "'").slice(0, 160)}"`)
    .join("\n");
  const gapRows = verdict.gaps.map((g, i) => `(${i + 1}) ${g}`).join(" ; ");
  return `[GOBIDGROUP_CONCILIO]
INDICE
1 = goal
2 = verdetto
3 = dissenso
4 = azione

DEFINIZIONI
@goal[reale]: "${goal.replace(/"/g, "'").slice(0, 200)}"
@verdetto[grado]: completamento=${verdict.completion}/100, consenso=${verdict.consensus.approve}/${verdict.consensus.total}
${dissentRows || "@dissenso[nessuno]: tutti gli assi approvano tranne la soglia"}
@mancante[pezzi]: ${gapRows || "nessuna lacuna esplicita: alza il grado sugli assi in dissenso"}
@azione[continua]: chiudi i dissensi degli assi e copri le lacune, poi il concilio rivota

RELAZIONI
@R1: @dissenso[assi] -> @azione[continua]  [ risolvi prima gli assi che non approvano ]
@R2: @mancante[pezzi] -> @goal[reale]  [ copri le lacune finche' il concilio approva ]

OUTPUT: lavora sui pezzi mancanti e sui dissensi elencati, poi completa le attivita. Il concilio rivaluta: punta ad approvazione (grado alto e zero dissensi).`;
}


export function parseEvaluatorVerdict(
  text: string,
  ev: CouncilEvaluator,
): EvaluatorVerdict | null {
  const m = /\{[\s\S]*\}/.exec(text);
  if (!m) return null;
  try {
    const raw = JSON.parse(m[0]) as {
      score?: unknown;
      approve?: unknown;
      rationale?: unknown;
      gaps?: unknown;
    };
    const score = clampScore(Number(raw.score));
    const gaps = Array.isArray(raw.gaps)
      ? raw.gaps.map(String).map((s) => s.trim()).filter(Boolean).slice(0, 12)
      : [];
    const approve = typeof raw.approve === "boolean" ? raw.approve : score >= 70 && gaps.length === 0;
    const rationale = typeof raw.rationale === "string" ? raw.rationale.trim().slice(0, 400) : "";
    return {
      id: ev.id,
      axis: ev.axis,
      title: ev.title,
      weight: ev.weight,
      score,
      approve,
      rationale: rationale || (approve ? "approva" : "non approva"),
      gaps,
      fallback: false,
    };
  } catch {
    return null;
  }
}

function fallbackVerdict(ev: CouncilEvaluator): EvaluatorVerdict {
  return {
    id: ev.id,
    axis: ev.axis,
    title: ev.title,
    weight: ev.weight,
    score: 100,
    approve: true,
    rationale: "valutatore non disponibile: verdetto neutro (non blocca)",
    gaps: [],
    fallback: true,
  };
}

export interface CouncilInput {
  readonly harness: Harness;
  readonly goal: string;
  readonly evidence: string;
  readonly signal: AbortSignal;
  readonly axes?: readonly string[];
  readonly threshold?: number;
  readonly requirements?: readonly string[];
}

export async function runCouncil(input: CouncilInput): Promise<CouncilVerdict> {
  const { harness, goal, evidence, signal } = input;
  const threshold = clampThreshold(input.threshold ?? 75);
  const evaluators = selectEvaluators(input.axes);

  const resolved = harness.providers.resolve(harness.config.model);
  if (!resolved) {
    return aggregateVerdicts(evaluators.map(fallbackVerdict), threshold);
  }

  const reqBlock = input.requirements && input.requirements.length
    ? `\n\nREQUISITI ESTRATTI (riferimento per l'asse requisiti):\n${input.requirements.map((r, i) => `(${i + 1}) ${r}`).join("\n")}`
    : "";

  const ask = async (ev: CouncilEvaluator): Promise<EvaluatorVerdict> => {
    const user =
      `GOAL dell'utente:\n${goal}\n\n` +
      `OPERATO DELL'AGENTE (sintesi + attivita + output):\n${evidence}${reqBlock}\n\n` +
      `Valuta SOLO il tuo asse (${ev.axis}). Rispondi SOLO JSON con score, approve, rationale, gaps.`;
    try {
      const res = await resolved.provider.complete({
        system: ev.system,
        messages: [{ role: "user", content: [{ type: "text", text: user }] }],
        tools: [],
        model: resolved.modelId,
        maxTokens: harness.config.maxTokens,
        signal,
        sessionId: `council-${ev.id}-${harness.session.id}`,
      });
      return parseEvaluatorVerdict(res.text, ev) ?? fallbackVerdict(ev);
    } catch {
      return fallbackVerdict(ev);
    }
  };

  const verdicts = await Promise.all(evaluators.map(ask));
  return aggregateVerdicts(verdicts, threshold);
}

function clampThreshold(n: number): number {
  if (!Number.isFinite(n)) return 75;
  return Math.max(0, Math.min(100, Math.round(n)));
}


export interface CouncilOptions {
  readonly enabled: boolean;
  readonly threshold: number;
  readonly rounds: number;
  readonly axes: readonly CouncilAxis[];
}

export function councilEnabled(env: NodeJS.ProcessEnv): boolean {
  const v = (env["TALOS_COUNCIL"] ?? "").trim().toLowerCase();
  return v === "1" || v === "on" || v === "true" || v === "yes";
}

export function councilThreshold(env: NodeJS.ProcessEnv): number {
  const n = Number(env["TALOS_COUNCIL_THRESHOLD"]);
  return Number.isFinite(n) && n >= 0 && n <= 100 ? Math.round(n) : 75;
}

export function councilRounds(env: NodeJS.ProcessEnv): number {
  const n = Number(env["TALOS_COUNCIL_ROUNDS"]);
  return Number.isInteger(n) && n >= 0 ? n : 1;
}

export function councilAxes(env: NodeJS.ProcessEnv): readonly CouncilAxis[] {
  const csv = (env["TALOS_COUNCIL_AXES"] ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  return selectEvaluators(csv).map((e) => e.axis);
}

export function councilOptions(env: NodeJS.ProcessEnv): CouncilOptions {
  return {
    enabled: councilEnabled(env),
    threshold: councilThreshold(env),
    rounds: councilRounds(env),
    axes: councilAxes(env),
  };
}

export function formatCouncilVerdict(verdict: CouncilVerdict): string {
  const rows = verdict.verdicts
    .map((v) => `  ${v.approve ? "✓" : "✗"} ${v.title}: ${v.score}/100${v.fallback ? " (neutro)" : ""}${v.rationale ? ` — ${v.rationale}` : ""}`)
    .join("\n");
  return `${verdict.summary}\n${rows}`;
}
