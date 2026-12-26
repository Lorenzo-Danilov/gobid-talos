import type { Harness } from "../core/bootstrap.js";
import type { VassalReport } from "./kingdom.js";
import {
  runSelfImprove,
  type SelfImproveReport,
  type ImprovementVision,
} from "./self-improve.js";
import { clampScore } from "../core/values.js";
import { currentVision } from "./task-vision.js";
import { buildVisionBlock } from "./vision.js";


export interface KingdomKpi {
  readonly castles: number;
  readonly succeeded: number;
  readonly failed: number;
  readonly rooms: number;
  readonly merged: number;
  readonly mergeConflicts: number;
  readonly emptyVassals: number;
  readonly executionScore: number;
}

export function computeKingdomKpi(reports: readonly VassalReport[]): KingdomKpi {
  const castles = reports.length;
  const succeeded = reports.filter((r) => r.ok).length;
  const failed = castles - succeeded;
  const rooms = reports.reduce((acc, r) => acc + (r.rooms || 0), 0);
  const merged = reports.filter((r) => r.merge?.ok).length;
  const mergeConflicts = reports.filter((r) => r.merge && !r.merge.ok).length;
  const emptyVassals = reports.filter(
    (r) => r.ok && (r.rooms || 0) === 0 && !r.summary.trim(),
  ).length;

  const executionScore = scoreExecution({
    castles,
    succeeded,
    mergeConflicts,
    emptyVassals,
  });

  return { castles, succeeded, failed, rooms, merged, mergeConflicts, emptyVassals, executionScore };
}

function scoreExecution(p: {
  castles: number;
  succeeded: number;
  mergeConflicts: number;
  emptyVassals: number;
}): number {
  if (p.castles === 0) return 100;
  const successRatio = p.succeeded / p.castles;
  let score = successRatio * 100;
  score -= (p.mergeConflicts / p.castles) * 50;
  score -= (p.emptyVassals / p.castles) * 15;
  return clampScore(score);
}

export function buildKingdomEvidence(opts: {
  readonly reports: readonly VassalReport[];
  readonly kpi: KingdomKpi;
  readonly roomIndex?: string;
}): string {
  const { reports, kpi, roomIndex } = opts;
  const head =
    `VERIFICA ATTIVITA: ${kpi.succeeded}/${kpi.castles} collaboratori ok, ` +
    `${kpi.rooms} attivita, merge ${kpi.merged} ok / ${kpi.mergeConflicts} conflitti, ` +
    `collaboratori vuoti ${kpi.emptyVassals}, executionScore ${kpi.executionScore}/100`;
  const perCastle = reports
    .map((r) => {
      const status = r.ok ? "ok" : "FALLITO";
      const mg = r.merge ? (r.merge.ok ? ", merge ok" : `, merge ${r.merge.conflict ? "CONFLITTO" : "errore"}`) : "";
      const err = r.error ? `, errore: ${r.error}` : "";
      const body = r.summary.trim() ? r.summary.trim().slice(0, 600) : "(nessun output)";
      return `[${r.slug}] ${status} (${r.rooms} attivita${mg}${err}): ${body}`;
    })
    .join("\n");
  const idx = roomIndex && roomIndex.trim()
    ? `\n\nATTIVITA ARCHIVIATE (dettaglio recuperabile):\n${roomIndex.trim().slice(0, 2000)}`
    : "";
  return `${head}\n\nESITO PER GRUPPO:\n${perCastle}${idx}`;
}


export function kingdomVisionFromGoal(goal: string): ImprovementVision {
  return { finalGoal: goal.trim(), title: "Piano" };
}


export interface KingdomGateVerdict {
  readonly kpi: KingdomKpi;
  readonly alignment: SelfImproveReport;
  readonly executionThreshold: number;
  readonly delivered: boolean;
  readonly reason: string;
}

export function kingdomKpiThreshold(env: NodeJS.ProcessEnv): number {
  const n = Number(env["TALOS_KINGDOM_KPI_THRESHOLD"]);
  return Number.isFinite(n) && n >= 0 && n <= 100 ? Math.round(n) : 80;
}

export function kingdomKpiRounds(env: NodeJS.ProcessEnv): number {
  const n = Number(env["TALOS_KINGDOM_KPI_ROUNDS"]);
  return Number.isInteger(n) && n >= 0 ? n : 1;
}

export function decideKingdomGate(opts: {
  readonly kpi: KingdomKpi;
  readonly alignment: SelfImproveReport;
  readonly executionThreshold: number;
}): KingdomGateVerdict {
  const { kpi, alignment, executionThreshold } = opts;
  const execOk = kpi.executionScore >= executionThreshold;
  if (alignment.fallback) return { kpi, alignment, executionThreshold, delivered: false,
    reason: `esecuzione ${kpi.executionScore}/100 (soglia ${executionThreshold})`
      + (execOk ? "" : `, ${kpi.failed} falliti/${kpi.mergeConflicts} conflitti`)
      + `, allineamento non verificato: ${alignment.reason ?? "motivo sconosciuto"}` };
  const mustCount = alignment.proposals.filter((p) => p.priority === "must").length;
  const delivered = execOk && alignment.atVision;
  const reason = delivered
    ? `piano consegnabile: esecuzione ${kpi.executionScore}/100 (soglia ${executionThreshold}), allineamento ${alignment.alignment}/100`
    : `piano da rinforzare: esecuzione ${kpi.executionScore}/100 (soglia ${executionThreshold})` +
      (execOk ? "" : `, ${kpi.failed} falliti/${kpi.mergeConflicts} conflitti`) +
      (alignment.atVision ? "" : `, allineamento ${alignment.alignment}/100, ${mustCount} must residui`);
  return { kpi, alignment, executionThreshold, delivered, reason };
}


export interface KingdomGateInput {
  readonly harness: Harness;
  readonly reports: readonly VassalReport[];
  readonly goal: string;
  readonly vision?: ImprovementVision | string;
  readonly roomIndex?: string;
  readonly signal: AbortSignal;
  readonly executionThreshold?: number;
  readonly threshold?: number;
  readonly maxProposals?: number;
}

export async function runKingdomGate(input: KingdomGateInput): Promise<KingdomGateVerdict> {
  const kpi = computeKingdomKpi(input.reports);
  const executionThreshold = input.executionThreshold ?? kingdomKpiThreshold(process.env);
  const evidence = buildKingdomEvidence({
    reports: input.reports,
    kpi,
    ...(input.roomIndex ? { roomIndex: input.roomIndex } : {}),
  });
  const agreed = currentVision(input.harness.config.sessionDir, input.harness.session.id);
  const vision = input.vision ?? (agreed ? buildVisionBlock(agreed) : kingdomVisionFromGoal(input.goal));

  const alignment = await runSelfImprove({
    harness: input.harness,
    vision,
    evidence,
    goal: input.goal,
    signal: input.signal,
    ...(input.threshold !== undefined ? { threshold: input.threshold } : {}),
    ...(input.maxProposals !== undefined ? { maxProposals: input.maxProposals } : {}),
  });

  return decideKingdomGate({ kpi, alignment, executionThreshold });
}


export function buildKingdomImproveSteer(goal: string, verdict: KingdomGateVerdict): string {
  const g = goal.replace(/"/g, "'").slice(0, 200);
  const { kpi, alignment } = verdict;
  const must = alignment.proposals.filter((p) => p.priority === "must");
  const rows = (must.length ? must : alignment.proposals.slice(0, 5))
    .map(
      (p, i) =>
        `(${i + 1}) [${p.priority}/${p.category}] ${p.text}${p.visionRef ? ` <${p.visionRef}>` : ""} (impatto ${p.impact})`,
    )
    .join(" ; ");
  const execGap =
    kpi.failed > 0 || kpi.mergeConflicts > 0 || kpi.emptyVassals > 0
      ? `collaboratori falliti=${kpi.failed}, conflitti merge=${kpi.mergeConflicts}, collaboratori vuoti=${kpi.emptyVassals}`
      : "esecuzione completa";
  return `[GOBIDGROUP_ATTIVITA_MIGLIORA]
INDICE
1 = goal
2 = kpi
3 = vision
4 = azione

DEFINIZIONI
@goal[reale]: "${g}"
@kpi[esecuzione]: ${kpi.executionScore}/100 (soglia ${verdict.executionThreshold}) · ${execGap}
@vision[allineamento]: ${alignment.fallback ? "non verificato" : `${alignment.alignment}/100 verso l'obiettivo finale (must residui=${must.length})`}
@proposta[gap]: ${rows || "nessuna proposta esplicita: rifinisci verso l'obiettivo finale"}
@azione[colma]: NON consegni un piano parziale; PRIMA risolvi i gap di esecuzione (rilavora i gruppi falliti, integra i conflitti), POI realizza le proposte must verso la Vision

RELAZIONI
@R1: @kpi[esecuzione] -> @azione[colma]  [ i fallimenti di esecuzione vanno chiusi per primi ]
@R2: @vision[allineamento] -> @proposta[gap]  [ il gap verso l'obiettivo diventa proposte ]
@R3: @proposta[gap] -> @azione[colma]  [ realizza i must, poi rivaluta ]

OUTPUT: colma i gap del piano col lavoro reale (esecuzione prima, poi proposte must verso la Vision) e completa le attivita con gobidgroup_mark. Il gate KPI rivaluta.`;
}


export function formatKingdomGate(verdict: KingdomGateVerdict): string {
  const { kpi, alignment } = verdict;
  if (alignment.fallback) return `Verifica incompleta · ${verdict.reason}`;
  const head = verdict.delivered
    ? `Piano consegnabile · esecuzione ${kpi.executionScore}/100 · allineamento ${alignment.alignment}/100`
    : `Piano da rinforzare · ${verdict.reason}`;
  const rows = alignment.proposals
    .slice(0, 6)
    .map((p) => `  - [${p.priority}/${p.category}] ${p.text}${p.rationale ? ` — ${p.rationale}` : ""}`)
    .join("\n");
  return rows ? `${head}\n${rows}` : head;
}
