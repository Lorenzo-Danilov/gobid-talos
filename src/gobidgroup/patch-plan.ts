export type PatchPlanStatus = "draft" | "approved" | "applied" | "verified" | "abandoned";

export type RiskSeverity = "low" | "medium" | "high";

export type TestStatus = "pending" | "passed" | "failed";

export type FileChangeKind = "create" | "modify" | "delete" | "rename";

export interface PatchFile {
  readonly path: string;
  readonly kind: FileChangeKind;
  readonly reason?: string;
}

export interface PatchContract {
  readonly id: string;
  readonly name: string;
  readonly impact: "uses" | "changes" | "breaks";
  readonly note?: string;
}

export interface PatchRisk {
  readonly id: string;
  readonly text: string;
  readonly severity: RiskSeverity;
  readonly mitigation?: string;
}

export interface PatchTest {
  readonly id: string;
  readonly text: string;
  readonly status: TestStatus;
}

export interface PatchPlan {
  readonly version: 1;
  readonly id: string;
  readonly taskRef?: string;
  readonly goal: string;
  readonly status: PatchPlanStatus;
  readonly files: readonly PatchFile[];
  readonly contracts: readonly PatchContract[];
  readonly risks: readonly PatchRisk[];
  readonly tests: readonly PatchTest[];
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface PatchPlanDraft {
  readonly id?: string;
  readonly taskRef?: string;
  readonly goal: string;
  readonly status?: PatchPlanStatus;
  readonly files?: ReadonlyArray<Partial<PatchFile> & { readonly path: string }>;
  readonly contracts?: ReadonlyArray<Partial<PatchContract> & { readonly name: string }>;
  readonly risks?: ReadonlyArray<Partial<PatchRisk> & { readonly text: string }>;
  readonly tests?: ReadonlyArray<Partial<PatchTest> & { readonly text: string }>;
}

export const PATCH_PLAN_SCHEMA_VERSION = 1 as const;

const FILE_KINDS: ReadonlySet<FileChangeKind> = new Set(["create", "modify", "delete", "rename"]);
const CONTRACT_IMPACTS: ReadonlySet<PatchContract["impact"]> = new Set(["uses", "changes", "breaks"]);
const RISK_SEVERITIES: ReadonlySet<RiskSeverity> = new Set(["low", "medium", "high"]);
const TEST_STATUSES: ReadonlySet<TestStatus> = new Set(["pending", "passed", "failed"]);
const PLAN_STATUSES: ReadonlySet<PatchPlanStatus> = new Set([
  "draft", "approved", "applied", "verified", "abandoned",
]);

const MAX_FILES = 50;
const MAX_CONTRACTS = 30;
const MAX_RISKS = 30;
const MAX_TESTS = 30;


function nowIso(): string {
  return new Date().toISOString();
}

function asString(v: unknown): string {
  return typeof v === "string" ? v : v == null ? "" : String(v);
}

function normalizeFileKind(v: unknown): FileChangeKind {
  const s = asString(v).trim().toLowerCase();
  return FILE_KINDS.has(s as FileChangeKind) ? (s as FileChangeKind) : "modify";
}

function normalizeImpact(v: unknown): PatchContract["impact"] {
  const s = asString(v).trim().toLowerCase();
  return CONTRACT_IMPACTS.has(s as PatchContract["impact"]) ? (s as PatchContract["impact"]) : "uses";
}

function normalizeSeverity(v: unknown): RiskSeverity {
  const s = asString(v).trim().toLowerCase();
  return RISK_SEVERITIES.has(s as RiskSeverity) ? (s as RiskSeverity) : "medium";
}

function normalizeTestStatus(v: unknown): TestStatus {
  const s = asString(v).trim().toLowerCase();
  return TEST_STATUSES.has(s as TestStatus) ? (s as TestStatus) : "pending";
}

function normalizeStatus(v: unknown): PatchPlanStatus {
  const s = asString(v).trim().toLowerCase();
  return PLAN_STATUSES.has(s as PatchPlanStatus) ? (s as PatchPlanStatus) : "draft";
}

function normalizeFiles(raw: unknown): readonly PatchFile[] {
  if (!Array.isArray(raw)) return [];
  const out: PatchFile[] = [];
  for (const f of raw) {
    const obj = (f ?? {}) as Record<string, unknown>;
    const path = asString(obj["path"]).trim();
    if (!path) continue;
    const reason = asString(obj["reason"]).trim();
    out.push({
      path,
      kind: normalizeFileKind(obj["kind"]),
      ...(reason ? { reason } : {}),
    });
    if (out.length >= MAX_FILES) break;
  }
  return out;
}

function normalizeContracts(raw: unknown): readonly PatchContract[] {
  if (!Array.isArray(raw)) return [];
  const out: PatchContract[] = [];
  for (const c of raw) {
    const obj = (c ?? {}) as Record<string, unknown>;
    const name = asString(obj["name"]).trim();
    if (!name) continue;
    const id = asString(obj["id"]).trim() || `C${out.length + 1}`;
    const note = asString(obj["note"]).trim();
    out.push({
      id,
      name,
      impact: normalizeImpact(obj["impact"]),
      ...(note ? { note } : {}),
    });
    if (out.length >= MAX_CONTRACTS) break;
  }
  return out;
}

function normalizeRisks(raw: unknown): readonly PatchRisk[] {
  if (!Array.isArray(raw)) return [];
  const out: PatchRisk[] = [];
  for (const r of raw) {
    const obj = (r ?? {}) as Record<string, unknown>;
    const text = asString(obj["text"]).trim();
    if (!text) continue;
    const id = asString(obj["id"]).trim() || `R${out.length + 1}`;
    const mitigation = asString(obj["mitigation"]).trim();
    out.push({
      id,
      text,
      severity: normalizeSeverity(obj["severity"]),
      ...(mitigation ? { mitigation } : {}),
    });
    if (out.length >= MAX_RISKS) break;
  }
  return out;
}

function normalizeTests(raw: unknown): readonly PatchTest[] {
  if (!Array.isArray(raw)) return [];
  const out: PatchTest[] = [];
  for (const t of raw) {
    const obj = (t ?? {}) as Record<string, unknown>;
    const text = asString(obj["text"]).trim();
    if (!text) continue;
    const id = asString(obj["id"]).trim() || `T${out.length + 1}`;
    out.push({ id, text, status: normalizeTestStatus(obj["status"]) });
    if (out.length >= MAX_TESTS) break;
  }
  return out;
}

export interface PatchPlanIssue {
  readonly field: string;
  readonly message: string;
}

export function validatePatchPlan(p: PatchPlan): readonly PatchPlanIssue[] {
  const issues: PatchPlanIssue[] = [];
  if (!p.id.trim()) issues.push({ field: "id", message: "id mancante" });
  if (!p.goal.trim()) issues.push({ field: "goal", message: "goal (obiettivo della patch) mancante" });
  if (p.files.length === 0) issues.push({ field: "files", message: "nessun file da modificare" });
  if (p.version !== PATCH_PLAN_SCHEMA_VERSION) {
    issues.push({ field: "version", message: `versione schema attesa ${PATCH_PLAN_SCHEMA_VERSION}` });
  }
  dupCheck(p.contracts.map((c) => c.id), "contracts", issues);
  dupCheck(p.risks.map((r) => r.id), "risks", issues);
  dupCheck(p.tests.map((t) => t.id), "tests", issues);
  return issues;
}

function dupCheck(ids: readonly string[], field: string, issues: PatchPlanIssue[]): void {
  const seen = new Set<string>();
  for (const id of ids) {
    if (seen.has(id)) issues.push({ field: `${field}.${id}`, message: "id duplicato" });
    seen.add(id);
  }
}

export function isPatchPlanValid(p: PatchPlan): boolean {
  return validatePatchPlan(p).length === 0;
}

export function createPatchPlan(draft: PatchPlanDraft, opts?: { readonly now?: string; readonly id?: string }): PatchPlan {
  const ts = opts?.now ?? nowIso();
  return {
    version: PATCH_PLAN_SCHEMA_VERSION,
    id: asString(draft.id ?? opts?.id).trim() || "P1",
    ...(asString(draft.taskRef).trim() ? { taskRef: asString(draft.taskRef).trim() } : {}),
    goal: asString(draft.goal).trim(),
    status: normalizeStatus(draft.status ?? "draft"),
    files: normalizeFiles(draft.files),
    contracts: normalizeContracts(draft.contracts),
    risks: normalizeRisks(draft.risks),
    tests: normalizeTests(draft.tests),
    createdAt: ts,
    updatedAt: ts,
  };
}

export function parsePatchPlan(text: string, opts?: { readonly now?: string }): PatchPlan | null {
  const m = /\{[\s\S]*\}/.exec(text);
  if (!m) return null;
  let root: Record<string, unknown>;
  try {
    root = JSON.parse(m[0]) as Record<string, unknown>;
  } catch {
    return null;
  }
  const ts = opts?.now ?? nowIso();
  const createdAt = asString(root["createdAt"]).trim() || ts;
  const updatedAt = asString(root["updatedAt"]).trim() || ts;
  const taskRef = asString(root["taskRef"]).trim();
  return {
    version: PATCH_PLAN_SCHEMA_VERSION,
    id: asString(root["id"]).trim() || "P1",
    ...(taskRef ? { taskRef } : {}),
    goal: asString(root["goal"]).trim(),
    status: normalizeStatus(root["status"]),
    files: normalizeFiles(root["files"]),
    contracts: normalizeContracts(root["contracts"]),
    risks: normalizeRisks(root["risks"]),
    tests: normalizeTests(root["tests"]),
    createdAt,
    updatedAt,
  };
}

export function updatePatchPlan(
  p: PatchPlan,
  patch: Partial<Pick<PatchPlan, "goal" | "status" | "files" | "contracts" | "risks" | "tests" | "taskRef">>,
  opts?: { readonly now?: string },
): PatchPlan {
  return {
    ...p,
    ...(patch.goal !== undefined ? { goal: asString(patch.goal).trim() } : {}),
    ...(patch.status !== undefined ? { status: normalizeStatus(patch.status) } : {}),
    ...(patch.taskRef !== undefined ? { taskRef: asString(patch.taskRef).trim() || undefined } : {}),
    ...(patch.files !== undefined ? { files: normalizeFiles(patch.files) } : {}),
    ...(patch.contracts !== undefined ? { contracts: normalizeContracts(patch.contracts) } : {}),
    ...(patch.risks !== undefined ? { risks: normalizeRisks(patch.risks) } : {}),
    ...(patch.tests !== undefined ? { tests: normalizeTests(patch.tests) } : {}),
    updatedAt: opts?.now ?? nowIso(),
  };
}


export function patchPlanToJSON(p: PatchPlan): string {
  return JSON.stringify(orderedPlan(p), null, 2);
}

export function patchPlanFromJSON(json: string, opts?: { readonly now?: string }): PatchPlan | null {
  return parsePatchPlan(json, opts);
}

function orderedPlan(p: PatchPlan): Record<string, unknown> {
  return {
    version: p.version,
    id: p.id,
    ...(p.taskRef ? { taskRef: p.taskRef } : {}),
    goal: p.goal,
    status: p.status,
    files: p.files.map((f) => ({
      path: f.path,
      kind: f.kind,
      ...(f.reason ? { reason: f.reason } : {}),
    })),
    contracts: p.contracts.map((c) => ({
      id: c.id,
      name: c.name,
      impact: c.impact,
      ...(c.note ? { note: c.note } : {}),
    })),
    risks: p.risks.map((r) => ({
      id: r.id,
      text: r.text,
      severity: r.severity,
      ...(r.mitigation ? { mitigation: r.mitigation } : {}),
    })),
    tests: p.tests.map((t) => ({ id: t.id, text: t.text, status: t.status })),
    createdAt: p.createdAt,
    updatedAt: p.updatedAt,
  };
}


export interface PatchPlanSummary {
  readonly files: number;
  readonly contracts: number;
  readonly breakingContracts: number;
  readonly risks: number;
  readonly highRisks: number;
  readonly tests: number;
  readonly testsPassed: number;
}

export function patchPlanSummary(p: PatchPlan): PatchPlanSummary {
  return {
    files: p.files.length,
    contracts: p.contracts.length,
    breakingContracts: p.contracts.filter((c) => c.impact === "breaks").length,
    risks: p.risks.length,
    highRisks: p.risks.filter((r) => r.severity === "high").length,
    tests: p.tests.length,
    testsPassed: p.tests.filter((t) => t.status === "passed").length,
  };
}

export interface PatchPlanVerification {
  readonly ratio: number;
  readonly verified: boolean;
  readonly testsPassed: number;
  readonly testsTotal: number;
  readonly testsFailed: number;
}

export function patchPlanVerification(p: PatchPlan): PatchPlanVerification {
  const total = p.tests.length;
  const passed = p.tests.filter((t) => t.status === "passed").length;
  const failed = p.tests.filter((t) => t.status === "failed").length;
  return {
    ratio: total === 0 ? 0 : passed / total,
    verified: total > 0 && passed === total,
    testsPassed: passed,
    testsTotal: total,
    testsFailed: failed,
  };
}

const FILE_KIND_TAG: Record<FileChangeKind, string> = {
  create: "CREATE",
  modify: "MODIFY",
  delete: "DELETE",
  rename: "RENAME",
};

const SEVERITY_TAG: Record<RiskSeverity, string> = {
  low: "LOW",
  medium: "MED",
  high: "HIGH",
};

function q(s: string, max = 200): string {
  return s.replace(/"/g, "'").slice(0, max);
}

export function buildPatchPlanBlock(p: PatchPlan): string {
  if (!p.goal.trim()) return "";
  const fileDefs = p.files.map((f) => {
    const why = f.reason ? ` -> ${q(f.reason, 120)}` : "";
    return `@${FILE_KIND_TAG[f.kind]}[${q(f.path, 160)}]:${why || " -"}`;
  });
  const contractDefs = p.contracts.map(
    (c) => `@${c.id}[${c.impact}]: ${q(c.name, 160)}${c.note ? ` -> ${q(c.note, 120)}` : ""}`,
  );
  const riskDefs = p.risks.map(
    (r) => `@${r.id}[${SEVERITY_TAG[r.severity]}]: ${q(r.text, 160)}${r.mitigation ? ` (mitiga: ${q(r.mitigation, 120)})` : ""}`,
  );
  const testDefs = p.tests.map(
    (t) => `@${t.id}[${t.status}]: ${q(t.text, 160)}`,
  );
  const ver = patchPlanVerification(p);

  return `[GOBIDGROUP_PATCH_PLAN ${p.id}]
INDICE
1 = goal
2 = file
3 = contratti
4 = rischi
5 = test

DEFINIZIONI
@goal[patch]: "${q(p.goal)}"
@stato[ciclo]: ${p.status}${p.taskRef ? ` (attivita ${p.taskRef})` : ""}
${fileDefs.length ? fileDefs.join("\n") : "@file[nessuno]: -"}
${contractDefs.length ? contractDefs.join("\n") : "@contratti[nessuno]: -"}
${riskDefs.length ? riskDefs.join("\n") : "@rischi[nessuno]: -"}
${testDefs.length ? testDefs.join("\n") : "@test[nessuno]: -"}

RELAZIONI
@R-edit: @goal[patch] -> @file  [ la modifica tocca questi file per l'obiettivo ]
@R-contract: @file -> @contratti  [ i file alterano/usano queste superfici ]
@R-risk: @contratti -> @rischi  [ i cambi di contratto generano regressioni potenziali ]
@R-verify: @rischi -> @test  [ i test coprono i rischi prima del verify ]

OUTPUT: piano di patch ${p.id}; verificato=${ver.verified} (test ${ver.testsPassed}/${ver.testsTotal}, falliti ${ver.testsFailed}). Edita solo i file elencati, poi esegui i test.`;
}
