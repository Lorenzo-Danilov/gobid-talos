import type { Harness } from "../core/bootstrap.js";
import { collapseSpaces } from "../core/text.js";



export interface ImprovementFeature {
  readonly id?: string;
  readonly title?: string;
  readonly name?: string;
  readonly description?: string;
  readonly priority?: string;
  readonly done?: boolean;
}

export interface ReadinessCriterionLike {
  readonly id?: string;
  readonly text?: string;
  readonly description?: string;
  readonly met?: boolean;
}

export interface ImprovementValue {
  readonly statement?: string;
  readonly text?: string;
  readonly metrics?: readonly string[];
}

export interface ImprovementVision {
  readonly id?: string;
  readonly title?: string;
  readonly finalGoal?: string;
  readonly value?: ImprovementValue | string;
  readonly features?: readonly ImprovementFeature[];
  readonly readinessCriteria?: readonly ReadinessCriterionLike[];
  readonly summary?: string;
}


export type ImprovementCategory =
  | "feature"
  | "quality"
  | "ux"
  | "robustness"
  | "performance"
  | "alignment";

export type ImprovementPriority = "must" | "should" | "could";

export interface ImprovementProposal {
  readonly text: string;
  readonly category: ImprovementCategory;
  readonly priority: ImprovementPriority;
  readonly impact: number;
  readonly effort?: "small" | "medium" | "large";
  readonly visionRef?: string;
  readonly rationale?: string;
}

export interface SelfImproveReport {
  readonly alignment: number;
  readonly atVision: boolean;
  readonly proposals: readonly ImprovementProposal[];
  readonly summary: string;
  readonly fallback: boolean;
  readonly reason?: string;
}


export function selfImproveEnabled(env: NodeJS.ProcessEnv): boolean {
  const v = (env["TALOS_SELF_IMPROVE"] ?? "").trim().toLowerCase();
  return v === "1" || v === "on" || v === "true" || v === "yes";
}

export function selfImproveRounds(env: NodeJS.ProcessEnv): number {
  const n = Number(env["TALOS_SELF_IMPROVE_ROUNDS"]);
  return Number.isInteger(n) && n >= 0 ? n : 2;
}

export function selfImproveThreshold(env: NodeJS.ProcessEnv): number {
  const n = Number(env["TALOS_SELF_IMPROVE_THRESHOLD"]);
  return Number.isFinite(n) && n >= 0 && n <= 100 ? Math.round(n) : 85;
}

export function selfImproveMaxProposals(env: NodeJS.ProcessEnv): number {
  const n = Number(env["TALOS_SELF_IMPROVE_MAX"]);
  return Number.isInteger(n) && n > 0 && n <= 32 ? n : 8;
}

export interface SelfImproveOptions {
  readonly enabled: boolean;
  readonly rounds: number;
  readonly threshold: number;
  readonly maxProposals: number;
}

export function selfImproveOptions(env: NodeJS.ProcessEnv): SelfImproveOptions {
  return {
    enabled: selfImproveEnabled(env),
    rounds: selfImproveRounds(env),
    threshold: selfImproveThreshold(env),
    maxProposals: selfImproveMaxProposals(env),
  };
}


function clamp100(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(100, Math.round(n)));
}

function normPriority(p?: string): ImprovementPriority {
  const v = (p ?? "").trim().toLowerCase();
  if (v === "must" || v === "should" || v === "could") return v;
  if (v === "high" || v === "critical" || v === "p0" || v === "p1") return "must";
  if (v === "medium" || v === "p2") return "should";
  if (v === "low" || v === "minor" || v === "nice-to-have" || v === "p3") return "could";
  return "should";
}

const CATEGORIES: ReadonlySet<ImprovementCategory> = new Set([
  "feature",
  "quality",
  "ux",
  "robustness",
  "performance",
  "alignment",
]);

function normCategory(c?: string): ImprovementCategory {
  const v = (c ?? "").trim().toLowerCase();
  if (CATEGORIES.has(v as ImprovementCategory)) return v as ImprovementCategory;
  if (v === "functionality" || v === "feat") return "feature";
  if (v === "test" || v === "tests" || v === "maintainability" || v === "refactor") return "quality";
  if (v === "ui" || v === "usability" || v === "design") return "ux";
  if (v === "error" || v === "errors" || v === "resilience" || v === "edge" || v === "security") return "robustness";
  if (v === "perf" || v === "speed" || v === "efficiency") return "performance";
  if (v === "scope" || v === "drift" || v === "vision") return "alignment";
  return "feature";
}

function normEffort(e?: string): "small" | "medium" | "large" | undefined {
  const v = (e ?? "").trim().toLowerCase();
  if (v === "small" || v === "s" || v === "low") return "small";
  if (v === "medium" || v === "m" || v === "mid") return "medium";
  if (v === "large" || v === "l" || v === "high" || v === "big") return "large";
  return undefined;
}

const PRIORITY_RANK: Readonly<Record<ImprovementPriority, number>> = { must: 0, should: 1, could: 2 };

function sortProposals(list: readonly ImprovementProposal[]): ImprovementProposal[] {
  return [...list].sort((a, b) => {
    const pr = PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority];
    if (pr !== 0) return pr;
    return b.impact - a.impact;
  });
}

function dedupeProposals(list: readonly ImprovementProposal[]): ImprovementProposal[] {
  const seen = new Set<string>();
  const out: ImprovementProposal[] = [];
  for (const p of list) {
    const key = p.text.toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(p);
  }
  return out;
}


export function aggregateProposals(opts: {
  readonly proposals: readonly ImprovementProposal[];
  readonly alignment?: number;
  readonly threshold?: number;
  readonly maxProposals?: number;
}): SelfImproveReport {
  const threshold = clamp100(opts.threshold ?? 85);
  const maxProposals = opts.maxProposals && opts.maxProposals > 0 ? opts.maxProposals : 8;

  const ordered = dedupeProposals(sortProposals(opts.proposals)).slice(0, maxProposals);
  const mustCount = ordered.filter((p) => p.priority === "must").length;

  const alignment = typeof opts.alignment === "number" && Number.isFinite(opts.alignment)
    ? clamp100(opts.alignment)
    : deriveAlignment(ordered);

  const atVision = mustCount === 0 && alignment >= threshold;

  const summary = atVision
    ? `auto-miglioramento: ALLINEATO alla Vision (${alignment}/100, ${ordered.length} proposte minori)`
    : `auto-miglioramento: ${ordered.length} proposte (${mustCount} must) · allineamento ${alignment}/100, soglia ${threshold}`;

  return {
    alignment,
    atVision,
    proposals: ordered,
    summary,
    fallback: false,
  };
}

export function unverifiedReport(reason: string): SelfImproveReport {
  return { alignment: 0, atVision: false, proposals: [], summary: `auto-miglioramento: allineamento NON VERIFICATO (${reason})`, fallback: true, reason };
}

function deriveAlignment(proposals: readonly ImprovementProposal[]): number {
  if (!proposals.length) return 100;
  let penalty = 0;
  for (const p of proposals) {
    const base = p.priority === "must" ? 18 : p.priority === "should" ? 8 : 3;
    penalty += base * (0.5 + (clamp100(p.impact) / 100) * 0.5);
  }
  return clamp100(100 - penalty);
}


export function visionToText(vision: ImprovementVision | string | undefined): string {
  if (!vision) return "";
  if (typeof vision === "string") return collapseSpaces(vision);
  if (vision.summary && vision.summary.trim()) return vision.summary.trim();

  const parts: string[] = [];
  if (vision.title) parts.push(`TITOLO: ${collapseSpaces(vision.title)}`);
  if (vision.finalGoal) parts.push(`OBIETTIVO FINALE: ${collapseSpaces(vision.finalGoal)}`);

  const value = vision.value;
  if (typeof value === "string" && value.trim()) {
    parts.push(`VALORE: ${collapseSpaces(value)}`);
  } else if (value && typeof value === "object") {
    const stmt = value.statement ?? value.text;
    if (stmt) parts.push(`VALORE: ${collapseSpaces(stmt)}`);
    if (value.metrics?.length) parts.push(`METRICHE: ${value.metrics.map((m) => collapseSpaces(m)).join("; ")}`);
  }

  const feats = (vision.features ?? [])
    .map((f) => {
      const name = f.title ?? f.name ?? "";
      if (!name) return "";
      const pr = f.priority ? `[${normPriority(f.priority)}] ` : "";
      const done = f.done ? " (fatto)" : "";
      const desc = f.description ? ` — ${collapseSpaces(f.description)}` : "";
      return `- ${pr}${collapseSpaces(name)}${desc}${done}`;
    })
    .filter(Boolean);
  if (feats.length) parts.push(`FUNZIONALITA' ATTESE:\n${feats.join("\n")}`);

  const crits = (vision.readinessCriteria ?? [])
    .map((c) => {
      const text = c.text ?? c.description ?? "";
      if (!text) return "";
      return `- ${collapseSpaces(text)}${c.met ? " (soddisfatto)" : ""}`;
    })
    .filter(Boolean);
  if (crits.length) parts.push(`CRITERI DI PRONTO:\n${crits.join("\n")}`);

  return parts.join("\n");
}


const ENGINE_SYSTEM = `# Motore di auto-miglioramento — confronto STATO vs VISION
INDICE
1 = vision
2 = stato
3 = gap
4 = proposta

DEFINIZIONI
@vision[finale]: lo stato IDEALE desiderato dall'utente (obiettivo finale, valore, funzionalita' attese, criteri di pronto)
@stato[corrente]: cio' che e' stato effettivamente realizzato finora (operato, attivita, output)
@gap[misura]: distanza stato->vision; alignment 0..100 (100=vision gia' realizzata, 0=lontanissimo)
@proposta[regola]: ogni proposta AVVICINA lo stato alla Vision; concreta, azionabile, frase imperativa breve
@proposta[campi]: category(feature|quality|ux|robustness|performance|alignment), priority(must|should|could), impact 0..100, effort(small|medium|large), visionRef(feature/criterio di riferimento se noto), rationale
@priorita[criterio]: must=essenziale per la Vision, should=migliora molto, could=rifinitura
@bilancia[no_rumore]: proponi SOLO miglioramenti reali verso la Vision; niente perfezionismo, niente proposte generiche

RELAZIONI
@R1: @vision[finale] -> @gap[misura]  [ misura quanto manca alla Vision ]
@R2: @gap[misura] -> @proposta[regola]  [ ogni gap diventa una proposta azionabile ]
@R3: @proposta[regola] -> @priorita[criterio]  [ ordina per impatto sulla Vision ]

OUTPUT: SOLO JSON {"alignment": 0-100, "proposals": [{"text","category","priority","impact","effort","visionRef","rationale"}]}. Niente prosa fuori dal JSON, niente markdown.`;


interface RawProposal {
  text?: unknown;
  category?: unknown;
  priority?: unknown;
  impact?: unknown;
  effort?: unknown;
  visionRef?: unknown;
  rationale?: unknown;
}

export function normalizeProposal(raw: RawProposal): ImprovementProposal | null {
  const text = collapseSpaces(String(raw.text ?? ""));
  if (!text) return null;
  const impactRaw = Number(raw.impact);
  const priority = normPriority(typeof raw.priority === "string" ? raw.priority : undefined);
  const impact = Number.isFinite(impactRaw)
    ? clamp100(impactRaw)
    : priority === "must" ? 90 : priority === "should" ? 60 : 30;
  const effort = normEffort(typeof raw.effort === "string" ? raw.effort : undefined);
  const visionRef = raw.visionRef ? collapseSpaces(String(raw.visionRef)) : "";
  const rationale = raw.rationale ? collapseSpaces(String(raw.rationale)).slice(0, 400) : "";
  return {
    text: text.slice(0, 300),
    category: normCategory(typeof raw.category === "string" ? raw.category : undefined),
    priority,
    impact,
    ...(effort ? { effort } : {}),
    ...(visionRef ? { visionRef: visionRef.slice(0, 120) } : {}),
    ...(rationale ? { rationale } : {}),
  };
}

export function parseProposals(text: string): ImprovementProposal[] {
  const m = /\{[\s\S]*\}/.exec(text);
  if (!m) return [];
  try {
    const raw = JSON.parse(m[0]) as { proposals?: unknown };
    const list = Array.isArray(raw.proposals) ? raw.proposals : [];
    return list
      .map((p) => normalizeProposal((p ?? {}) as RawProposal))
      .filter((x): x is ImprovementProposal => x !== null);
  } catch {
    return [];
  }
}

export function parseReport(
  text: string,
  opts?: { readonly threshold?: number; readonly maxProposals?: number },
): SelfImproveReport {
  const m = /\{[\s\S]*\}/.exec(text);
  if (!m) return unverifiedReport("risposta del modello non strutturata");
  try {
    const raw = JSON.parse(m[0]) as { alignment?: unknown; proposals?: unknown };
    const list = Array.isArray(raw.proposals) ? raw.proposals : [];
    const proposals = list
      .map((p) => normalizeProposal((p ?? {}) as RawProposal))
      .filter((x): x is ImprovementProposal => x !== null);
    const alignment = raw.alignment !== null && raw.alignment !== "" && Number.isFinite(Number(raw.alignment)) ? clamp100(Number(raw.alignment)) : undefined;
    if (alignment === undefined && !proposals.length) return unverifiedReport("il modello non ha dato una valutazione");
    return aggregateProposals({ proposals, ...(alignment !== undefined ? { alignment } : {}), ...opts });
  } catch {
    return unverifiedReport("JSON del modello non valido");
  }
}


export interface SelfImproveInput {
  readonly harness: Harness;
  readonly vision: ImprovementVision | string | undefined;
  readonly evidence: string;
  readonly goal?: string;
  readonly signal: AbortSignal;
  readonly threshold?: number;
  readonly maxProposals?: number;
}

export async function runSelfImprove(input: SelfImproveInput): Promise<SelfImproveReport> {
  const { harness, evidence, signal } = input;
  const threshold = clamp100(input.threshold ?? 85);
  const maxProposals = input.maxProposals && input.maxProposals > 0 ? input.maxProposals : 8;
  const opts = { threshold, maxProposals };

  const visionText = visionToText(input.vision);
  if (!visionText.trim()) return unverifiedReport("nessuna Vision con cui confrontare il lavoro");

  const resolved = harness.providers.resolve(harness.config.model);
  if (!resolved) return unverifiedReport("provider non disponibile");

  const goalBlock = input.goal ? `GOAL IMMEDIATO DEL TASK:\n${input.goal}\n\n` : "";
  const user =
    `VISION FINALE (stato ideale desiderato):\n${visionText}\n\n` +
    goalBlock +
    `STATO CORRENTE (operato + attivita + output realizzati finora):\n${evidence.slice(0, 8000)}\n\n` +
    `Confronta lo STATO CORRENTE con la VISION. Stima l'allineamento (0..100) e ` +
    `genera proposte di miglioramento CONCRETE e prioritizzate che avvicinano lo ` +
    `stato alla Vision. Rispondi SOLO JSON {"alignment", "proposals":[...]}.`;

  try {
    const res = await resolved.provider.complete({
      system: ENGINE_SYSTEM,
      messages: [{ role: "user", content: [{ type: "text", text: user }] }],
      tools: [],
      model: resolved.modelId,
      maxTokens: harness.config.maxTokens,
      ...(harness.config.effort ? { effort: harness.config.effort } : {}),
      signal,
      sessionId: `self-improve-${harness.session.id}`,
    });
    if (res.refusal) return unverifiedReport("il provider ha rifiutato la richiesta");
    if (res.stopReason === "error") return unverifiedReport(`errore del provider: ${collapseSpaces(res.text).slice(0, 160) || "senza dettagli"}`);
    if (res.stopReason === "max_tokens") return unverifiedReport("risposta del modello troncata");
    return parseReport(res.text, opts);
  } catch (error) {
    return unverifiedReport(error instanceof Error ? error.message.slice(0, 160) : String(error).slice(0, 160));
  }
}


export function buildSelfImproveSteer(goal: string, report: SelfImproveReport): string {
  const g = goal.replace(/"/g, "'").slice(0, 200);
  const rows = report.proposals
    .map(
      (p, i) =>
        `(${i + 1}) [${p.priority}/${p.category}] ${p.text}${p.visionRef ? ` <${p.visionRef}>` : ""} (impatto ${p.impact})`,
    )
    .join(" ; ");
  const mustCount = report.proposals.filter((p) => p.priority === "must").length;
  return `[GOBIDGROUP_AUTO_MIGLIORAMENTO]
INDICE
1 = goal
2 = vision
3 = proposta
4 = azione

DEFINIZIONI
@goal[reale]: "${g}"
@vision[allineamento]: ${report.fallback ? "non verificato" : `stato_corrente=${report.alignment}/100 verso la Vision finale (must residui=${mustCount})`}
@proposta[miglioramenti]: ${rows || "nessuna proposta esplicita: rifinisci verso la Vision"}
@azione[migliora]: NON ti fermi allo stato attuale; avvicina il lavoro alla VISION finale realizzando le proposte (must prima)

RELAZIONI
@R1: @vision[allineamento] -> @proposta[miglioramenti]  [ il gap verso la Vision diventa proposte ]
@R2: @proposta[miglioramenti] -> @azione[migliora]  [ realizza prima le proposte must, poi should ]
@R3: @azione[migliora] -> @goal[reale]  [ finche' lo stato non e' allineato alla Vision ]

OUTPUT: realizza le proposte di miglioramento elencate (priorita' must prima) col lavoro reale e completa le attivita con gobidgroup_mark. Punta ad allineare lo stato alla Vision: il motore rivaluta.`;
}

export function selfImproveSummary(report: SelfImproveReport): string {
  return report.summary;
}

export function formatSelfImproveReport(report: SelfImproveReport): string {
  if (report.fallback) return `Allineamento non verificato: ${report.reason ?? "motivo sconosciuto"}`;
  const head = report.atVision
    ? `Allineato alla Vision (${report.alignment}/100)`
    : `Allineamento ${report.alignment}/100 — ${report.proposals.length} proposte`;
  const rows = report.proposals
    .map(
      (p) =>
        `  - [${p.priority}/${p.category}] ${p.text}${p.effort ? ` (sforzo ${p.effort})` : ""}${p.rationale ? ` — ${p.rationale}` : ""}`,
    )
    .join("\n");
  return rows ? `${head}\n${rows}` : head;
}


interface RealVisionShape {
  readonly id?: string;
  readonly title?: string;
  readonly finalGoal?: string;
  readonly value?: ImprovementValue | string;
  readonly features?: readonly ImprovementFeature[];
  readonly readinessCriteria?: readonly ReadinessCriterionLike[];
}

export function fromVision(vision: RealVisionShape | ImprovementVision, summary?: string): ImprovementVision {
  if (summary && summary.trim()) {
    return { ...(vision as ImprovementVision), summary: summary.trim() };
  }
  return vision as ImprovementVision;
}
