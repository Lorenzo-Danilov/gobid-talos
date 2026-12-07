import type { ContextCandidate, ContextKind } from "./context-candidate.js";
import type { MemoryDomain } from "./memory-store.js";


export type DevZone =
  | "system"
  | "mission"
  | "constraints"
  | "decisions"
  | "codegraph"
  | "failures"
  | "evidence"
  | "patchplan"
  | "recall"
  | "tool"
  | "user"
  | "tail";

export const DEV_ZONE_ORDER: readonly DevZone[] = [
  "system",
  "mission",
  "constraints",
  "decisions",
  "codegraph",
  "failures",
  "evidence",
  "patchplan",
  "recall",
  "tool",
  "user",
  "tail",
];

const DEV_ZONE_HEADER: Readonly<Record<DevZone, string>> = {
  system: "[DEV:SYSTEM_INVARIANTS]",
  mission: "[DEV:MISSION_TECNICA]",
  constraints: "[DEV:VINCOLI_NON_NEGOZIABILI]",
  decisions: "[DEV:DECISIONI_ARCHITETTURALI]",
  codegraph: "[DEV:CODE_GRAPH_CALDO]",
  failures: "[DEV:ERRORI_E_TEST]",
  evidence: "[DEV:EVIDENCE_SLOTS]",
  patchplan: "[DEV:PATCH_PLAN]",
  recall: "[DEV:RECALL_HANDLES]",
  tool: "[DEV:TOOL_STATE]",
  user: "[DEV:USER_TURN]",
  tail: "[DEV:TAIL_ANCHOR]",
};

export type DevZoneContent = Partial<Record<DevZone, string>>;


export interface DevMissionAnchorInput {
  readonly goal: string;
  readonly stack?: readonly string[];
  readonly done?: string;
  readonly scope?: readonly string[];
}

export function buildDevMissionAnchor(input: DevMissionAnchorInput): string {
  const lines = ["INDICE", "1 = missione", "2 = stack", "3 = ambito", "4 = done", "", "DEFINIZIONI"];
  lines.push(`@missione[tecnica]: "${esc(input.goal)}"`);
  if (input.stack?.length) {
    lines.push(`@stack[attivo]: ${input.stack.map((s) => esc(s)).join(", ")}`);
  }
  if (input.scope?.length) {
    lines.push(`@ambito[moduli]: ${input.scope.map((s) => esc(s)).join(", ")}`);
  }
  if (input.done) lines.push(`@done[definizione]: "${esc(input.done)}"`);
  lines.push("", "OUTPUT: la missione tecnica e' la bussola; non uscire dall'ambito senza motivo.");
  return lines.join("\n");
}

export interface DevTailAnchorInput {
  readonly goal: string;
  readonly constraints?: readonly string[];
  readonly activeDecisions?: readonly string[];
  readonly nextAction?: string;
  readonly requiredTests?: readonly string[];
  readonly recallPolicy?: boolean;
}

export function buildDevTailAnchor(input: DevTailAnchorInput): string {
  const lines = [
    "INDICE",
    "1 = missione",
    "2 = vincoli",
    "3 = decisioni",
    "4 = azione",
    "5 = test_obbligatori",
    "",
    "DEFINIZIONI",
  ];
  lines.push(`@missione[ora]: "${esc(input.goal)}"`);
  if (input.constraints?.length) {
    lines.push(`@vincoli[ricorda]: ${input.constraints.map((c) => `"${esc(c)}"`).join(", ")}`);
  }
  if (input.activeDecisions?.length) {
    lines.push(`@decisioni[attive]: ${input.activeDecisions.map((d) => `"${esc(d)}"`).join(", ")}`);
  }
  if (input.nextAction) lines.push(`@azione[adesso]: "${esc(input.nextAction)}"`);
  if (input.requiredTests?.length) {
    lines.push(`@test[obbligatori]: ${input.requiredTests.map((t) => `"${esc(t)}"`).join(", ")}`);
  }
  if (input.recallPolicy) {
    lines.push("@recall[regola]: se dipende dal passato e manca tra le prove, usa recall, NON indovinare");
  }
  lines.push(
    "",
    "OUTPUT: esegui @azione restando dentro @vincoli e @decisioni; NON dichiarare finito finche' @test[obbligatori] non passano.",
  );
  return lines.join("\n");
}


export type DevCategory = "decisions" | "codegraph" | "failures" | "patchplan" | "evidence";

const FAILURE_TERMS = ["test", "tests", "fail", "failure", "failed", "error", "errore", "stacktrace", "assert", "regression"];
const PATCH_TERMS = ["patch", "diff", "hunk", "changeset", "edit", "refactor", "migration"];
const CODEGRAPH_TERMS = ["symbol", "simbolo", "function", "funzione", "class", "classe", "module", "modulo", "import", "export", "graph", "grafo", "dependency", "dipendenza", "ref", "call"];

const FAILURE_DOMAINS = new Set<MemoryDomain>(["tests", "test", "failures", "ci"]);
const PATCH_DOMAINS = new Set<MemoryDomain>(["patch", "patches", "patchplan"]);
const CODEGRAPH_DOMAINS = new Set<MemoryDomain>(["code", "codegraph", "graph", "symbols"]);

export function categorizeCandidate(c: ContextCandidate): DevCategory {
  if (c.kind === "decision" || c.domain === "decisions") return "decisions";

  const terms = new Set(c.terms.map((t) => t.toLowerCase()));
  const hay = `${c.subject} ${c.summary}`.toLowerCase();
  const has = (list: readonly string[]): boolean => list.some((t) => terms.has(t) || hay.includes(t));

  if (FAILURE_DOMAINS.has(c.domain) || has(FAILURE_TERMS)) return "failures";
  if (PATCH_DOMAINS.has(c.domain) || (c.domain === "plan" && has(PATCH_TERMS)) || has(PATCH_TERMS)) return "patchplan";
  if (CODEGRAPH_DOMAINS.has(c.domain) || c.kind === "file" || has(CODEGRAPH_TERMS)) return "codegraph";
  return "evidence";
}

export function categorizeCandidates(
  cands: readonly ContextCandidate[],
): Readonly<Record<DevCategory, readonly ContextCandidate[]>> {
  const buckets: Record<DevCategory, ContextCandidate[]> = {
    decisions: [],
    codegraph: [],
    failures: [],
    patchplan: [],
    evidence: [],
  };
  for (const c of cands) buckets[categorizeCandidate(c)].push(c);
  return buckets;
}


export function renderDecisions(cands: readonly ContextCandidate[]): string {
  if (!cands.length) return "";
  const lines = ["INDICE", "1 = decisioni_attive", "", "DEFINIZIONI"];
  for (const c of cands) lines.push(`@decisione[${c.id}]: "${oneLine(c.summary || c.subject, 140)}"`);
  lines.push("", "OUTPUT: le decisioni architetturali attive vincolano ogni modifica.");
  return lines.join("\n");
}

export function renderCodeGraph(cands: readonly ContextCandidate[]): string {
  if (!cands.length) return "";
  const lines = ["INDICE", "1 = simboli_e_file_caldi", "", "DEFINIZIONI"];
  for (const c of cands) {
    const detail = oneLine(c.summary || c.subject, 110);
    lines.push(`@nodo[${c.id}]: ${kindLabel(c.kind)}, "${detail}"`);
  }
  lines.push("", "OUTPUT: questi sono i nodi del code graph piu' rilevanti al turno; espandi con recall <id>.");
  return lines.join("\n");
}

export function renderFailures(cands: readonly ContextCandidate[]): string {
  if (!cands.length) return "";
  const blocks: string[] = ["INDICE", "1 = errori_test_recenti", "", "DEFINIZIONI"];
  for (const c of cands) {
    const body = c.body ? `, dettaglio="${oneLine(c.body, 280)}"` : "";
    blocks.push(`@failure[${c.id}]: "${oneLine(c.summary || c.subject, 140)}"${body}`);
  }
  blocks.push("", "OUTPUT: risolvi gli errori/test rossi prima di aggiungere nuovo codice.");
  return blocks.join("\n");
}

export function renderPatchPlan(cands: readonly ContextCandidate[]): string {
  if (!cands.length) return "";
  const lines = ["INDICE", "1 = passi_patch", "", "DEFINIZIONI"];
  let i = 1;
  for (const c of cands) {
    lines.push(`@passo[${i}]: id=${c.id}, "${oneLine(c.summary || c.subject, 140)}"`);
    i += 1;
  }
  lines.push("", "OUTPUT: applica i passi del patch plan in ordine; ogni passo deve lasciare il codice verde.");
  return lines.join("\n");
}

export function renderEvidence(cands: readonly ContextCandidate[]): string {
  if (!cands.length) return "";
  const blocks: string[] = [];
  for (const c of cands) {
    blocks.push(
      [
        `[EVIDENCE:${c.id}]`,
        `domain=${c.domain}`,
        `kind=${c.kind}`,
        `subject=${oneLine(c.subject, 100)}`,
        `summary="${oneLine(c.summary, 160)}"`,
        `confidence=${c.trust}`,
        `supersededBy=${c.supersededBy ?? "null"}`,
        c.body ? `body="${oneLine(c.body, 360)}"` : "",
      ]
        .filter(Boolean)
        .join("\n"),
    );
  }
  return blocks.join("\n\n");
}

export function renderHandles(cands: readonly ContextCandidate[]): string {
  if (!cands.length) return "";
  const lines = ["INDICE", "1 = handles_richiamabili", "", "DEFINIZIONI"];
  for (const c of cands) lines.push(`@handle[${c.id}]: kind=${c.kind}, "${oneLine(c.summary || c.subject, 90)}"`);
  lines.push("", "OUTPUT: usa recall <id> per espandere un handle quando serve il dettaglio.");
  return lines.join("\n");
}


export function assembleDevLayout(content: DevZoneContent): string {
  const blocks: string[] = [];
  for (const zone of DEV_ZONE_ORDER) {
    const text = (content[zone] ?? "").trim();
    if (!text) continue;
    blocks.push(`${DEV_ZONE_HEADER[zone]}\n${text}`);
  }
  return blocks.join("\n\n");
}


function kindLabel(kind: ContextKind): string {
  switch (kind) {
    case "file":
      return "file";
    case "decision":
      return "decisione";
    case "task":
      return "task";
    case "room":
      return "attivita";
    case "note":
      return "nota";
    case "asset":
      return "asset";
    case "kingdom":
      return "lista";
    default:
      return "nodo";
  }
}

function oneLine(value: string, max: number): string {
  const s = value.replace(/\s+/g, " ").trim().replace(/"/g, "'");
  return s.length > max ? s.slice(0, max - 1).trimEnd() + "…" : s;
}

function esc(value: string): string {
  return value.replace(/\s+/g, " ").trim().replace(/"/g, "'");
}
