import { projectMemoryScopes, contextFrameWritten } from "./context-scope-index.js";
import { appendFrame, frameIndex, frameLogOwner, latestFrame } from "./context-frame-log.js";
import { migrateLegacyFile, sessionLogFile } from "../core/session-log.js";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { createHash } from "node:crypto";
import { basename, dirname, join, resolve } from "node:path";
import {
  isContinuationText,
  parseVibeMode,
  routeVibeMode,
  turnVibeModeBlock,
  vibeModeSpec,
  type VibeModeId,
  type VibeModeRoute,
  type VibeModeSelection,
  type VibeModeSpec,
} from "../core/vibe-modes.js";
import type { BudgetPolicy } from "./budget-allocator.js";
import type { ScoreWeights, TierThresholds } from "./context-scorer.js";
import { tokenize } from "./lexical-search.js";
import { focusTerms } from "./focus-terms.js";
import { withLockSync } from "./file-lock.js";
import { collapseSpaces, quoteSafe } from "../core/text.js";


export type ContextLeaseSource = "pinned" | "mission" | "turn" | "mode";

export interface ContextLease {
  readonly id: string;
  readonly term: string;
  readonly source: ContextLeaseSource;
  readonly weight: number;
  readonly createdTurn: number;
  readonly expiresAfterTurn: number | null;
}

export interface ContextReceipt {
  readonly generatedAt: number;
  readonly epoch: number;
  readonly mode: VibeModeId;
  readonly routeConfidence: number;
  readonly routeReasons: readonly string[];
  readonly memoryScopeId: string;
  readonly mission: string;
  readonly retrievalQuery: string;
  readonly focusTerms: readonly string[];
  readonly contextBudget: number;
  readonly proofChains: boolean;
  readonly inherited: boolean;
}

export interface GoalRevision {
  readonly turn: number;
  readonly text: string;
  readonly kind: "clarification" | "constraint";
  readonly createdAt: number;
}

export interface GoalContract {
  readonly epoch: number;
  readonly objective: string;
  readonly revisions: readonly GoalRevision[];
  readonly constraints: readonly string[];
  readonly successCriteria: readonly string[];
  readonly updatedAt: number;
}

export interface ContextFrame {
  readonly version: 1;
  readonly owner: string;
  readonly projectKey: string;
  readonly epoch: number;
  readonly turn: number;
  readonly selection: VibeModeSelection;
  readonly activeMode: VibeModeId;
  readonly mission: string;
  readonly contract?: GoalContract;
  readonly leases: readonly ContextLease[];
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly reset: boolean;
  readonly receipt: ContextReceipt | null;
}

export interface ContextFabricInput {
  readonly sessionDir: string;
  readonly frameId: string;
  readonly memoryScopeId: string;
  readonly cwd: string;
  readonly selection: VibeModeSelection;
  readonly env?: NodeJS.ProcessEnv;
  readonly userText: string;
  readonly inheritProjectFrame?: boolean;
  readonly now?: number;
}

export interface ContextFabricCompileOptions {
  readonly retrievalQuery: string;
  readonly totalTokens: number;
  readonly policy: BudgetPolicy;
  readonly weights: ScoreWeights;
  readonly thresholds: TierThresholds;
  readonly goal: string;
  readonly constraints: readonly string[];
  readonly success: string;
  readonly nextAction: string;
  readonly proofChains: boolean;
}

export interface ContextFabricResult {
  readonly frame: ContextFrame;
  readonly route: VibeModeRoute;
  readonly mode: VibeModeSpec;
  readonly rawUserText: string;
  readonly systemBlock: string;
  readonly compile: ContextFabricCompileOptions;
}

const FABRIC_DIR = "context-fabric";
const MAX_FOCUS_TERMS = 28;
const MAX_MISSION_CHARS = 480;

export function contextProjectKey(cwd: string): string {
  let canonical = resolve(cwd);
  try {
    canonical = realpathSync.native(canonical);
  } catch {
  }
  const normalized = process.platform === "win32" ? canonical.toLowerCase() : canonical;
  const digest = createHash("sha256").update(normalized).digest("hex").slice(0, 16);
  return `${safeName(basename(canonical) || "workspace")}-${digest}`;
}

export function contextFramePath(sessionDir: string, frameId: string): string {
  return join(sessionDir, FABRIC_DIR, `${safeName(frameId)}.json`);
}

export function loadContextFrame(
  sessionDir: string,
  frameId: string,
  projectKey: string,
  inherit = true,
): ContextFrame | null {
  const logOwner = frameLogOwner(frameId, safeName);
  const own = (logOwner ? logFrame(sessionDir, logOwner) : null) ?? readFrameFile(contextFramePath(sessionDir, frameId));
  if (own && own.projectKey === projectKey) return own;
  if (!inherit) return null;
  const candidates: { frame: ContextFrame; mtime: number }[] = [];
  const indexed = [...frameIndex(sessionDir).values()]
    .filter((entry) => entry.projectKey === projectKey && entry.owner !== frameId)
    .sort((a, b) => b.updatedAt - a.updatedAt || b.turn - a.turn || a.owner.localeCompare(b.owner));
  for (const entry of indexed) {
    const frame = logFrame(sessionDir, entry.owner);
    if (!frame || frame.projectKey !== projectKey || frame.owner === frameId) continue;
    candidates.push({ frame, mtime: frame.updatedAt });
    break;
  }
  const dir = join(sessionDir, FABRIC_DIR);
  let files: string[] = [];
  try {
    if (existsSync(dir)) files = readdirSync(dir).filter((name) => name.endsWith(".json"));
  } catch {
    files = [];
  }
  candidates.push(...files.flatMap((name) => {
    const path = join(dir, name);
    const frame = readFrameFile(path);
    if (!frame || frame.projectKey !== projectKey || frame.owner === frameId) return [];
    let mtime = frame.updatedAt;
    try { mtime = Math.max(mtime, statSync(path).mtimeMs); } catch { }
    return [{ frame, mtime }];
  }));
  return candidates
    .sort((a, b) => b.mtime - a.mtime || b.frame.turn - a.frame.turn || a.frame.owner.localeCompare(b.frame.owner))[0]
    ?.frame ?? null;
}

export function listContextMemoryScopes(sessionDir: string, projectKey: string): readonly string[] {
  return projectMemoryScopes(sessionDir, projectKey);
}

export function buildContextFabric(input: ContextFabricInput): ContextFabricResult {
  const now = input.now ?? Date.now();
  const projectKey = contextProjectKey(input.cwd);
  const ownPrevious = loadContextFrame(input.sessionDir, input.frameId, projectKey, false);
  const previous = ownPrevious ?? (input.inheritProjectFrame === false
    ? null
    : loadContextFrame(input.sessionDir, input.frameId, projectKey, true));
  const inherited = Boolean(previous && !ownPrevious);
  const rawUserText = extractRawUserText(input.userText);
  const continuation = isContinuationText(rawUserText);
  let route = routeVibeMode(input.selection, rawUserText, previous?.activeMode);
  const nextTurn = (previous?.turn ?? 0) + 1;
  const startsNewEpoch = shouldOpenEpoch(previous, rawUserText, inherited, continuation);
  if (startsNewEpoch && input.selection === "auto" && previous && route.resolved === previous.activeMode) {
    route = routeVibeMode("auto", rawUserText);
  }
  const mode = vibeModeSpec(route.resolved, input.env);
  if (mode.id !== route.resolved) route = { ...route, resolved: mode.id };
  const epoch = previous ? previous.epoch + (startsNewEpoch ? 1 : 0) : 1;
  const mission = missionFor(previous, rawUserText, startsNewEpoch, continuation);
  const contract = reconcileGoalContract({
    previous: previous?.contract,
    fallbackObjective: mission || previous?.mission || rawUserText,
    epoch,
    turn: nextTurn,
    startsNewEpoch,
    userText: rawUserText,
    continuation,
    now,
  });

  const leases = reconcileLeases({
    previous: previous?.leases ?? [],
    epoch,
    turn: nextTurn,
    startsNewEpoch,
    mission,
    userText: rawUserText,
    mode,
  });
  const activeTerms = leases.slice(0, MAX_FOCUS_TERMS).map((lease) => lease.term);
  const retrievalQuery = buildRetrievalQuery(rawUserText, mission, activeTerms);
  const receipt: ContextReceipt = {
    generatedAt: now,
    epoch,
    mode: mode.id,
    routeConfidence: route.confidence,
    routeReasons: route.reasons,
    memoryScopeId: input.memoryScopeId,
    mission,
    retrievalQuery,
    focusTerms: activeTerms,
    contextBudget: mode.context.totalTokens,
    proofChains: mode.context.proofChains,
    inherited,
  };
  const frame: ContextFrame = {
    version: 1,
    owner: input.frameId,
    projectKey,
    epoch,
    turn: nextTurn,
    selection: input.selection,
    activeMode: mode.id,
    mission,
    contract,
    leases,
    createdAt: startsNewEpoch || !previous ? now : previous.createdAt,
    updatedAt: now,
    reset: false,
    receipt,
  };
  writeContextFrame(input.sessionDir, frame);

  return {
    frame,
    route,
    mode,
    rawUserText,
    systemBlock: [turnVibeModeBlock(route, input.env), renderFabricBlock(frame, inherited, contract.objective), renderGoalContract(contract, frame.turn)].filter(Boolean).join("\n\n"),
    compile: {
      retrievalQuery,
      totalTokens: mode.context.totalTokens,
      policy: mode.context.policy,
      weights: mode.context.weights,
      thresholds: mode.context.thresholds,
      goal: goalContractAnchor(contract),
      constraints: dedupeText([...distinctFromGoal(contract, contract.constraints), ...mode.operatingRules]).slice(0, 20),
      success: dedupeText([...distinctFromGoal(contract, contract.successCriteria), ...mode.completionGates]).join("; "),
      nextAction: mode.firstMove,
      proofChains: mode.context.proofChains,
    },
  };
}

export function updateContextPins(input: {
  readonly sessionDir: string;
  readonly frameId: string;
  readonly cwd: string;
  readonly add?: readonly string[];
  readonly remove?: readonly string[];
  readonly now?: number;
}): ContextFrame | null {
  const projectKey = contextProjectKey(input.cwd);
  const previous = loadContextFrame(input.sessionDir, input.frameId, projectKey, true);
  if (!previous || previous.reset) return null;
  const now = input.now ?? Date.now();
  const remove = new Set((input.remove ?? []).flatMap((value) => pinTerms(value)));
  const kept = previous.leases.filter((lease) => lease.source !== "pinned" || !remove.has(lease.term));
  const additions = (input.add ?? []).flatMap((value) => pinTerms(value)).map((term) => makeLease(
    previous.epoch,
    term,
    "pinned",
    100,
    previous.turn,
    null,
  ));
  const frame: ContextFrame = {
    ...previous,
    owner: input.frameId,
    leases: dedupeAndSortLeases([...kept, ...additions]),
    updatedAt: now,
  };
  writeContextFrame(input.sessionDir, frame);
  return frame;
}

export function resetContextFrame(input: {
  readonly sessionDir: string;
  readonly frameId: string;
  readonly cwd: string;
  readonly selection?: VibeModeSelection;
  readonly preservePins?: boolean;
  readonly now?: number;
}): ContextFrame {
  const now = input.now ?? Date.now();
  const projectKey = contextProjectKey(input.cwd);
  const previous = loadContextFrame(input.sessionDir, input.frameId, projectKey, true);
  const frame: ContextFrame = {
    version: 1,
    owner: input.frameId,
    projectKey,
    epoch: (previous?.epoch ?? 0) + 1,
    turn: previous?.turn ?? 0,
    selection: input.selection ?? previous?.selection ?? "auto",
    activeMode: "classic",
    mission: "",
    leases: input.preservePins === false
      ? []
      : previous?.leases.filter((lease) => lease.source === "pinned") ?? [],
    createdAt: now,
    updatedAt: now,
    reset: true,
    receipt: null,
  };
  writeContextFrame(input.sessionDir, frame);
  return frame;
}

export function renderContextFrame(frame: ContextFrame | null): string {
  if (!frame || frame.reset) return "context fabric: nessun epoch attivo";
  const pinned = frame.leases.filter((lease) => lease.source === "pinned").map((lease) => lease.term);
  const expiring = frame.leases.filter((lease) => lease.expiresAfterTurn !== null).map((lease) => lease.term).slice(0, 12);
  const receipt = frame.receipt;
  return [
    `context fabric · epoch ${frame.epoch} · turno ${frame.turn} · mode ${frame.activeMode}`,
    `missione: ${frame.mission || "(non definita)"}`,
    frame.contract ? `contratto: ${frame.contract.revisions.length} revisioni · ${frame.contract.constraints.length} vincoli · ${frame.contract.successCriteria.length} criteri` : "",
    `pin: ${pinned.length ? pinned.join(", ") : "nessuno"}`,
    `focus con lease: ${expiring.length ? expiring.join(", ") : "nessuno"}`,
    receipt ? `budget: ${receipt.contextBudget} token · proof chains: ${receipt.proofChains ? "on" : "off"}` : "",
    receipt ? `route: ${receipt.routeReasons.join("; ") || "manuale"}` : "",
  ].filter(Boolean).join("\n");
}

function reconcileGoalContract(input: {
  readonly previous?: GoalContract;
  readonly fallbackObjective: string;
  readonly epoch: number;
  readonly turn: number;
  readonly startsNewEpoch: boolean;
  readonly userText: string;
  readonly continuation: boolean;
  readonly now: number;
}): GoalContract {
  const text = collapseSpaces(input.userText).slice(0, 1_200);
  if (input.startsNewEpoch || !input.previous || input.previous.epoch !== input.epoch) {
    return {
      epoch: input.epoch,
      objective: text && !input.continuation ? text : collapseSpaces(input.fallbackObjective).slice(0, 1_200),
      revisions: [],
      constraints: extractContractLines(text, "constraint"),
      successCriteria: extractContractLines(text, "success"),
      updatedAt: input.now,
    };
  }
  if (!text || input.continuation) return { ...input.previous, updatedAt: input.now };
  const kind = isConstraintText(text) ? "constraint" : "clarification";
  const duplicate = input.previous.revisions.some((revision) => normalizeContractText(revision.text) === normalizeContractText(text));
  const revision: GoalRevision = { turn: input.turn, text, kind, createdAt: input.now };
  const revisions: readonly GoalRevision[] = duplicate
    ? input.previous.revisions
    : [...input.previous.revisions, revision].slice(-32);
  return {
    ...input.previous,
    revisions,
    constraints: dedupeText([...input.previous.constraints, ...extractContractLines(text, "constraint")]).slice(-24),
    successCriteria: dedupeText([...input.previous.successCriteria, ...extractContractLines(text, "success")]).slice(-16),
    updatedAt: input.now,
  };
}

function isConstraintText(text: string): boolean {
  return /\b(?:non|senza|mai|solo|deve|devono|voglio|serve|bisogna|evita|attenzione|invece|piuttosto|must|should|without|never|only|do not)\b/i.test(text);
}

function extractContractLines(text: string, kind: "constraint" | "success"): readonly string[] {
  const pattern = kind === "constraint"
    ? /\b(?:non|senza|mai|solo|deve|devono|voglio|serve|bisogna|evita|attenzione|invece|piuttosto|must|should|without|never|only|do not)\b/i
    : /\b(?:funzion\w*|verific\w*|test\w*|mostr\w*|risultat\w*|success\w*|quando|deve|devono|must)\b/i;
  return dedupeText(text.split(/(?<=[.!?;])\s+|\r?\n/).map((line) => collapseSpaces(line).slice(0, 500)).filter((line) => line.length > 3 && pattern.test(line)));
}

function normalizeContractText(value: string): string {
  return collapseSpaces(value).toLowerCase().replace(/[^a-z0-9à-ÿ]+/gi, " ").trim();
}

function dedupeText(values: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const value of values) {
    const clean = collapseSpaces(value);
    const key = normalizeContractText(clean);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
  }
  return out;
}

function distinctFromGoal(contract: GoalContract, lines: readonly string[]): readonly string[] {
  const stated = new Set([contract.objective, ...contract.revisions.map((revision) => revision.text)].map(normalizeContractText));
  const objective = normalizeContractText(contract.objective);
  return lines.filter((line) => {
    const normalized = normalizeContractText(line);
    return !stated.has(normalized) && !(normalized && objective.includes(normalized));
  });
}

function goalContractAnchor(contract: GoalContract): string {
  const revisions = contract.revisions.slice(-4).map((revision) => `rev${revision.turn}: ${revision.text}`);
  return [contract.objective, ...revisions].filter(Boolean).join(" | ").slice(0, 2_400);
}

function latestRequestLine(contract: GoalContract, currentTurn: number): string {
  const latest = contract.revisions.at(-1);
  if (!latest) return "";
  const history = contract.revisions.length > 1 ? " (storico: recall goal=true)" : "";
  if (latest.turn === currentTurn) return `@richiesta[ultima]: ${latest.kind}: l'ultimo messaggio dell'utente${history}`;
  return `@richiesta[ultima]: t${latest.turn}/${latest.kind}: ${latest.text}${history}`;
}

function renderGoalContract(contract: GoalContract, currentTurn: number): string {
  return [
    "[TALOS_GOAL_CONTRACT]",
    `@obiettivo[corrente]: ${contract.objective}`,
    latestRequestLine(contract, currentTurn),
    ...distinctFromGoal(contract, contract.constraints).map((constraint, index) => `@vincolo[user-${index + 1}]: ${constraint}`),
    ...distinctFromGoal(contract, contract.successCriteria).map((criterion, index) => `@success[${index + 1}]: ${criterion}`),
    "OUTPUT: la richiesta piu recente prevale; non ripristinare requisiti superati.",
    "[/TALOS_GOAL_CONTRACT]",
  ].filter(Boolean).join("\n");
}

export function goalHistory(sessionDir: string, frameId: string): string {
  const owner = frameLogOwner(frameId, safeName);
  const frame = (owner ? logFrame(sessionDir, owner) : null) ?? readFrameFile(contextFramePath(sessionDir, frameId));
  const contract = frame?.contract;
  if (!contract) return "Nessuna missione registrata per questa sessione.";
  return [
    `missione (epoch ${contract.epoch}): ${contract.objective}`,
    ...contract.revisions.map((revision) => `t${revision.turn}/${revision.kind}: ${revision.text}`),
    ...contract.constraints.map((constraint) => `vincolo: ${constraint}`),
    ...contract.successCriteria.map((criterion) => `criterio: ${criterion}`),
  ].join("\n");
}

function reconcileLeases(input: {
  readonly previous: readonly ContextLease[];
  readonly epoch: number;
  readonly turn: number;
  readonly startsNewEpoch: boolean;
  readonly mission: string;
  readonly userText: string;
  readonly mode: VibeModeSpec;
}): readonly ContextLease[] {
  const retained = input.previous.filter((lease) => {
    if (lease.source === "pinned") return true;
    if (input.startsNewEpoch) return false;
    return lease.expiresAfterTurn === null || lease.expiresAfterTurn >= input.turn;
  });
  const mission = focusTerms(meaningfulTerms(input.mission)).map((term) => makeLease(
    input.epoch, term, "mission", 80, input.turn, null,
  ));
  const turn = focusTerms(meaningfulTerms(input.userText)).map((term) => makeLease(
    input.epoch, term, "turn", 60, input.turn, input.turn + 2,
  ));
  const mode = input.mode.context.focusTerms.flatMap((value) => meaningfulTerms(value)).map((term) => makeLease(
    input.epoch, term, "mode", 30, input.turn, input.turn + 1,
  ));
  return dedupeAndSortLeases([...retained, ...mission, ...turn, ...mode]);
}

function dedupeAndSortLeases(leases: readonly ContextLease[]): readonly ContextLease[] {
  const byTerm = new Map<string, ContextLease>();
  for (const lease of leases) {
    const current = byTerm.get(lease.term);
    if (!current || lease.weight > current.weight || (
      lease.weight === current.weight && (lease.expiresAfterTurn ?? Number.MAX_SAFE_INTEGER) > (current.expiresAfterTurn ?? Number.MAX_SAFE_INTEGER)
    )) byTerm.set(lease.term, lease);
  }
  return [...byTerm.values()].sort((a, b) => b.weight - a.weight);
}

function makeLease(
  epoch: number,
  term: string,
  source: ContextLeaseSource,
  weight: number,
  createdTurn: number,
  expiresAfterTurn: number | null,
): ContextLease {
  return {
    id: `${epoch}:${source}:${term}`,
    term,
    source,
    weight,
    createdTurn,
    expiresAfterTurn,
  };
}

function shouldOpenEpoch(
  previous: ContextFrame | null,
  userText: string,
  inherited: boolean,
  continuation: boolean,
): boolean {
  if (!previous || previous.reset || !previous.mission) return true;
  if (continuation) return false;
  if (inherited) return true;
  if (/\b(nuovo task|nuovo obiettivo|cambiamo argomento|passiamo a|invece occupati|new task|switch task|different task)\b/i.test(userText)) return true;
  const oldTerms = new Set(meaningfulTerms(previous.mission));
  const nextTerms = new Set(meaningfulTerms(userText));
  let overlap = 0;
  for (const term of nextTerms) if (oldTerms.has(term)) overlap += 1;
  const overlapRatio = overlap / Math.max(1, Math.min(oldTerms.size, nextTerms.size));
  if (overlapRatio >= 0.18 || hasFollowupReference(userText)) return false;

  return nextTerms.size >= 2;
}

function hasFollowupReference(value: string): boolean {
  const text = value.trim();
  return /^(?:e\s+|anche\b|inoltre\b|poi\b)/i.test(text) ||
    /\b(stess[oaie]|precedent[ei]|quest[oaie]|quell[oaie]|sopra|il fix|la modifica|l'implementazione|the same|previous|this|that change)\b/i.test(text) ||
    /^(?:in verit[aà]|in realt[aà]|anzi|actually|rather)(?=[\s,.:;!?]|$)/i.test(text) ||
    /\b(?:fixat|sistemat|corrett|aggiornat)[oaie]\b|\b(?:fixed|patched)\b/i.test(text) ||
    /\b(?:controlla|verifica|ricontrolla|riprova|check|verify|retry)[\s.!?]*$/i.test(text);
}

function missionFor(
  previous: ContextFrame | null,
  userText: string,
  startsNewEpoch: boolean,
  continuation: boolean,
): string {
  if (previous && !previous.reset && !startsNewEpoch && (continuation || previous.mission)) return previous.mission;
  return collapseSpaces(userText).slice(0, MAX_MISSION_CHARS);
}

function buildRetrievalQuery(userText: string, mission: string, focusTerms: readonly string[]): string {
  const parts = [collapseSpaces(userText).slice(0, 2_000)];
  if (mission && collapseSpaces(userText) !== mission) parts.push(mission);
  if (focusTerms.length) parts.push(focusTerms.join(" "));
  return parts.filter(Boolean).join("\n");
}

function missionValue(mission: string, objective: string | undefined): string {
  const sameAsObjective = objective !== undefined && mission.trim() !== "" && mission.trim() === objective.trim();
  return sameAsObjective ? "= @obiettivo[corrente]" : `"${quoteSafe(mission)}"`;
}

function renderFabricBlock(frame: ContextFrame, inherited: boolean, objective?: string): string {
  const pins = frame.leases.filter((lease) => lease.source === "pinned").map((lease) => lease.term);
  const working = frame.leases.filter((lease) => lease.source !== "pinned" && lease.source !== "turn").slice(0, 20).map((lease) => lease.term);
  return `[CONTEXT_FABRIC]
INDICE
1 = epoch
2 = control_lane
3 = working_lane
4 = evidence_lane
5 = quarantine_lane

DEFINIZIONI
@epoch[${frame.epoch}]: missione=${missionValue(frame.mission, objective)}, owner=${safeName(frame.owner)}, inherited=${inherited}
@lane[control]: mode=${frame.activeMode}, pin="${quoteSafe(pins.join(", ") || "nessuno")}" 
@lane[working]: focus="${quoteSafe(working.join(", ") || "nessuno")}" 
@lane[evidence]: accetta fatti passati solo se presenti negli evidence slot o recuperati con recall
@lane[quarantine]: epoch precedenti e lease scadute restano fuori dal prompt vivo; sono solo handle richiamabili
@lease[regola]: turn=scade, mission=dura_per_epoch, pinned=non_scade

OUTPUT: continua la missione dell'epoch; non sostituirla con un follow-up deittico come 'continua'.`;
}

function extractRawUserText(value: string): string {
  const marker = "\nINPUT_UTENTE\n";
  const index = value.lastIndexOf(marker);
  if (index >= 0) return value.slice(index + marker.length).trim();
  return value.trim();
}

function meaningfulTerms(value: string): readonly string[] {
  return [...new Set(tokenize(value).filter((term) => term.length >= 3 && term !== "continua" && term !== "continue"))];
}

function pinTerms(value: string): readonly string[] {
  const clean = collapseSpaces(value).replace(/^(?:"([\s\S]*)"|'([\s\S]*)')$/, (_match, double, single) => double ?? single ?? "");
  const normalizedPath = clean.replace(/\\/g, "/");
  const pathLike = /^[a-z]:\//i.test(normalizedPath) || /^\.{0,2}\//.test(normalizedPath) ||
    normalizedPath.startsWith("/") || /^[^\s/]+\/(?:[^/]+\/)*[^/]+$/.test(normalizedPath);
  return pathLike && normalizedPath
    ? [normalizedPath.toLowerCase()]
    : meaningfulTerms(clean);
}

function logFrame(sessionDir: string, owner: string): ContextFrame | null {
  try {
    const raw = latestFrame(sessionDir, owner);
    return isContextFrame(raw) ? raw : null;
  } catch {
    return null;
  }
}

function writeContextFrame(sessionDir: string, frame: ContextFrame): void {
  const path = contextFramePath(sessionDir, frame.owner);
  const owner = frameLogOwner(frame.owner, safeName);
  if (owner) {
    withLockSync(sessionLogFile(sessionDir, owner), () => {
      migrateLegacyFile(sessionDir, owner, "context_frame", path, (raw) => {
        try {
          const old = JSON.parse(raw) as unknown;
          return isContextFrame(old) ? [{ type: "context_frame" as const, data: old }] : [];
        } catch {
          return [];
        }
      });
      appendFrame(sessionDir, owner, frame);
    });
    contextFrameWritten(sessionDir, path);
    return;
  }
  mkdirSync(dirname(path), { recursive: true });
  withLockSync(path, () => {
    const temp = `${path}.${process.pid}.${Date.now()}.tmp`;
    writeFileSync(temp, JSON.stringify(frame, null, 2) + "\n", "utf8");
    try {
      renameSync(temp, path);
    } catch {
      rmSync(path, { force: true });
      renameSync(temp, path);
    }
  });
  contextFrameWritten(sessionDir, path);
}

function readFrameFile(path: string): ContextFrame | null {
  if (!existsSync(path)) return null;
  try {
    const raw = JSON.parse(readFileSync(path, "utf8")) as unknown;
    return isContextFrame(raw) ? raw : null;
  } catch {
    return null;
  }
}

function isContextFrame(value: unknown): value is ContextFrame {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const frame = value as Partial<ContextFrame>;
  const activeMode = parseVibeMode(frame.activeMode);
  return frame.version === 1 && typeof frame.owner === "string" && typeof frame.projectKey === "string" &&
    isFiniteNumber(frame.epoch) && isFiniteNumber(frame.turn) && typeof frame.mission === "string" &&
    Array.isArray(frame.leases) && frame.leases.every(isContextLease) &&
    activeMode !== undefined && activeMode !== "auto" && parseVibeMode(frame.selection) !== undefined &&
    isFiniteNumber(frame.createdAt) && isFiniteNumber(frame.updatedAt) && typeof frame.reset === "boolean" &&
    (frame.receipt === null || isContextReceipt(frame.receipt));
}

function isContextLease(value: unknown): value is ContextLease {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const lease = value as Partial<ContextLease>;
  return typeof lease.id === "string" && typeof lease.term === "string" &&
    (lease.source === "pinned" || lease.source === "mission" || lease.source === "turn" || lease.source === "mode") &&
    isFiniteNumber(lease.weight) && isFiniteNumber(lease.createdTurn) &&
    (lease.expiresAfterTurn === null || isFiniteNumber(lease.expiresAfterTurn));
}

function isContextReceipt(value: unknown): value is ContextReceipt {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const receipt = value as Partial<ContextReceipt>;
  const mode = parseVibeMode(receipt.mode);
  return isFiniteNumber(receipt.generatedAt) && isFiniteNumber(receipt.epoch) &&
    mode !== undefined && mode !== "auto" && isFiniteNumber(receipt.routeConfidence) &&
    Array.isArray(receipt.routeReasons) && receipt.routeReasons.every((item) => typeof item === "string") &&
    typeof receipt.memoryScopeId === "string" && typeof receipt.mission === "string" &&
    typeof receipt.retrievalQuery === "string" && Array.isArray(receipt.focusTerms) &&
    receipt.focusTerms.every((item) => typeof item === "string") && isFiniteNumber(receipt.contextBudget) &&
    typeof receipt.proofChains === "boolean" && typeof receipt.inherited === "boolean";
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function safeName(value: string): string {
  const safe = value.trim().replace(/[^a-zA-Z0-9._-]+/g, "-").replace(/^-+|-+$/g, "");
  return safe || "context";
}

