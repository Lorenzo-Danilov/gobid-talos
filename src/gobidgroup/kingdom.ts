import { reportAgent } from "../core/mod-native-events.js";
import { permittedHooks } from "../core/managed-policy.js";
import {customWorktreeDirectoryOffset,worktreeDirectoryOffset,isolatedAgentDirectory,isolatedAgentRoots,isolatedFilePolicy} from "./agent-worktree-directory.js";
import {delegationContext,nestedAgentSpawner,type DelegationContext,type WorkerTurnReport} from "./agent-delegation.js";
import {agentDirectory} from "../core/agent-directory.js";
import {trackAgentStart} from "../core/agent-start.js";
import {auxiliaryModel} from "../core/mod-model-selection.js";
import { createWorkerCommandClient, type WorkerCommandClient } from "./worker-command-client.js";
import { createWorkerEnvironment, cloneRuntimeEnvironment, runtimeEnvironmentView } from "../core/runtime-environment.js";
import { scopedHookHost, type HookHost } from "../hooks/scoped.js";
import { SessionStartEffects } from "../hooks/session-start.js";
import { workerSkillCatalog } from "../skills/worker-catalog.js";
import { workerExtensionFactory } from "./worker-extension-context.js";
import { workspaceSystemBlock } from "../core/workspace-roots.js";
import { createHookWorktree, removeHookWorktree } from "./worktree-hooks.js";
import { trackSessionUsage } from "../core/session-usage.js";
import { reviewPermission } from "../core/permission-review.js";
import { guardPermissionMode } from "../core/permission-policy.js";
import { loadPermissionRules, permissionDecision } from "../core/permission-rules.js";
import { RewindStore, type RewindReference } from "../core/rewind.js";
import { monitors } from "../core/monitors.js";
import { terminalManager } from "../core/interactive-terminal.js";
import { prepareAgentRuntime } from "../core/agent-runtime.js";
import { evaluateHook } from "../hooks/evaluate.js";
import { artifactReference, type ArtifactReference } from "./team-handoff.js";
import { workerStepCap, workerToolScope } from "./worker-tools.js";
import { resolveShell } from "../tools/builtin.js";
import { ToolOutputStore } from "../core/tool-result-store.js";
import { existsSync } from "node:fs";
import { resolve, sep } from "node:path";
import { runTurn, type AgentDeps } from "../core/agent.js";
import { Session } from "../core/session.js";
import { createWorkerInbox } from "./kingdom-live.js";
import { createWorkerSession } from "./worker-session.js";
import type { Harness } from "../core/bootstrap.js";
import { fileActor, withFileActor, type FileCoordinationContext } from "../core/file-coordination.js";
import type { PiConfig, TalosEffort } from "../core/config.js";
import type { AgentEvent, Provider, SpawnAgentSpec, ToolContext } from "../core/types.js";
import { RoomMemory } from "./room-memory.js";
import { GobidGroupPlanStore } from "./plan-store.js";
import { formatMandate, mandateFor, mandateGoal, type CastleMandate } from "./mandate.js";
import { launchGranularKingdom } from "./granular-kingdom.js";
import { scheduleTeam, validateTeamGraph } from "./team-scheduler.js";
import { disjointAreas } from "./team-areas.js";
export { disjointAreas } from "./team-areas.js";
import { formatGranularReport, granularConcurrency, type TaskUnit } from "./granular-launcher.js";
import {
  worktreeMode, repoRoot, resolveBaseBranch, vassalBranchName, worktreeDir,
  addWorktree, commitAll, mergeBack, removeWorktree, deleteBranch, runGit,
  type MergeResult,
} from "./worktree.js";


export interface CastleSpec extends SpawnAgentSpec {}

export interface VassalReport {
  readonly artifacts?: readonly import("./team-handoff.js").ArtifactReference[];
  readonly slug: string;
  readonly ok: boolean;
  readonly summary: string;
  readonly rooms: number;
  readonly model?: string;
  readonly role?: string;
  readonly parent?: string;
  readonly workstreamId?: string;
  readonly taskRefs?: readonly string[];
  readonly parentTaskRef?: string;
  readonly error?: string;
  readonly branch?: string;
  readonly worktree?: string;
  readonly workspaceBackend?: 'git'|'hook';
  readonly merge?: MergeResult;
  readonly recovery?: WorktreeRecovery;
}

export type WorktreeRecoveryReason =
  | "setup-failed"
  | "vassal-failed"
  | "commit-failed"
  | "merge-failed"
  | "cleanup-failed"
  | "custom-backend";

export interface WorktreeRecovery {
  readonly reason: WorktreeRecoveryReason;
  readonly worktree?: string;
  readonly commitRequired: boolean;
  readonly mergeRequired: boolean;
  readonly note: string;
}

export interface ConflictEntry {
  readonly slug: string;
  readonly branch: string;
  readonly conflict: boolean;
  readonly note: string;
  readonly worktree?: string;
  readonly reason?: WorktreeRecoveryReason;
  readonly commitRequired?: boolean;
  readonly mergeRequired?: boolean;
  readonly integrated?: boolean;
}

export function collectConflicts(reports: readonly VassalReport[]): ConflictEntry[] {
  const out: ConflictEntry[] = [];
  for (const r of reports) {
    if (r.recovery && r.branch) {
      out.push({
        slug: r.slug,
        branch: r.branch,
        conflict: r.merge?.conflict ?? false,
        note: r.recovery.note,
        ...(r.recovery.worktree ? { worktree: r.recovery.worktree } : {}),
        reason: r.recovery.reason,
        commitRequired: r.recovery.commitRequired,
        mergeRequired: r.recovery.mergeRequired,
        integrated: r.merge?.integrated === true,
      });
    } else if (r.merge && !r.merge.ok && r.branch) {
      out.push({
        slug: r.slug,
        branch: r.branch,
        conflict: r.merge.conflict,
        note: r.merge.note,
        integrated: r.merge.integrated === true,
      });
    }
  }
  return out;
}

export function formatConflictList(conflicts: readonly ConflictEntry[], base?: string): string {
  if (!conflicts.length) return "";
  const into = base ? ` in ${base}` : "";
  const rows = conflicts
    .map((c) => {
      const state = conflictState(c);
      const wt = c.worktree ? ` · worktree=${c.worktree}` : "";
      return `@ramo[${c.slug}]: ${c.branch} · ${state}${wt}${c.note ? ` · ${c.note}` : ""}`;
    })
    .join("\n");
  const inspect = conflicts
    .map((c) => c.worktree
      ? `  git -C ${quoteCommandArg(c.worktree)} status   # ispeziona il lavoro conservato di ${c.slug}`
      : `  git log --oneline ${base ? `${base}..` : ""}${c.branch}   # ispeziona il ramo conservato di ${c.slug}`)
    .join("\n");
  const commits = conflicts
    .filter((c) => c.commitRequired && c.worktree)
    .map((c) => `  git -C ${quoteCommandArg(c.worktree!)} add -A && git -C ${quoteCommandArg(c.worktree!)} commit   # salva prima del merge`)
    .join("\n");
  const merges = conflicts
    .filter((c) => c.mergeRequired !== false && !c.integrated)
    .map((c) => `  ${base ? `git switch ${base} && ` : ""}git merge --no-ff ${c.branch}   # verifica/risolvi, poi commit se richiesto`)
    .join("\n");
  const cleanup = conflicts
    .filter((c) => c.integrated)
    .map((c) => `${c.worktree ? `  git worktree remove ${quoteCommandArg(c.worktree)}\n` : ""}  git branch -d ${c.branch}`)
    .join("\n");
  const actions = [inspect, commits, merges, cleanup].filter(Boolean).join("\n");
  return `[STASH_DA_RISOLVERE]
@stato[sospeso]: ${conflicts.length} ramo/i di collaboratore da recuperare${into} (nessun lavoro e' stato eliminato)
${rows}
@azione[risoluzione]: ispeziona, committa se indicato, poi integra SOLO dal ramo base:
${actions}
@azione[pulizia]: solo dopo aver verificato il merge: git worktree remove <path> ; git branch -d <ramo>`;
}

function quoteCommandArg(value: string): string {
  return `"${value.replace(/\\/g, "/").replace(/"/g, '\\"')}"`;
}

function conflictState(entry: ConflictEntry): string {
  if (entry.integrated) return "merge completato, pulizia sospesa";
  if (entry.conflict) return "CONFLITTO di merge";
  if (entry.reason === "vassal-failed") return "collaboratore fallito, lavoro conservato";
  if (entry.reason === "setup-failed") return "setup worktree fallito";
  if (entry.reason === "commit-failed") return "commit fallito, lavoro conservato";
  return "merge fallito";
}

export interface KingdomWarmOptions {
  readonly delegation?:DelegationContext;
  readonly onWorkerComplete?:(slug:string,report:WorkerTurnReport)=>void;
  readonly resumeSessions?: Readonly<Record<string, string>>;
  readonly retainSessions?: boolean | "queued";
  readonly harness: Harness;
  readonly kingdomId: string;
  readonly castles: readonly CastleSpec[];
  readonly signal: AbortSignal;
  readonly confirm: (action: string, detail: string) => Promise<boolean>;
  readonly ask?: ToolContext["ask"];
  readonly fileCoordination?: FileCoordinationContext;
  readonly concurrency?: number;
  readonly onEvent?: (slug: string, event: AgentEvent) => void;
  readonly worktree?: boolean;
  readonly baseBranch?: string;
  readonly onNotice?: (text: string) => void;
  readonly onMemberState?: (slug: string, state: "running" | "completed" | "failed", report?: VassalReport) => void;
}

export function warmConcurrency(env: NodeJS.ProcessEnv, fallback = 8): number {
  const n = Number(env["TALOS_KINGDOM_CONCURRENCY"]);
  return Number.isInteger(n) && n > 0 ? n : fallback;
}

export function looksBigGoal(text: string): boolean {
  const t = text.trim();
  if (t.length >= 240) return true;
  if (t.split("\n").filter((l) => l.trim()).length >= 4) return true;
  const signals = (t.match(/\b(e poi|inoltre|vari|varie|multipl|in parallelo|workstream|diverse|diversi|piu'|più|oltre a)\b/gi) ?? []).length;
  return signals >= 2;
}

const DECOMPOSE_SYSTEM = `# Coordinatore del team

INDICE
1 = coordinatore
2 = obiettivo
3 = incarico
4 = indipendenza
5 = confine

DEFINIZIONI
@coordinatore[ruolo]: scompone un obiettivo grande in incarichi
@obiettivo[input]: macro-goal da spezzare
@incarico[unita]: sotto-obiettivo autonomo, che un collaboratore puo' portare a termine da solo
@indipendenza[regola]: gli incarichi non dipendono dall'output l'uno dell'altro nello stesso giro
@confine[criterio]: taglia per area/modulo/file, NON per fase sequenziale

RELAZIONI
@R1: @obiettivo[input] -> @incarico[unita]  [ scomponi in parti ]
@R2: @incarico[unita] -> @indipendenza[regola]  [ partono tutti insieme ]
@R3: @incarico[unita] -> @confine[criterio]  [ confini netti ]

OUTPUT: SOLO un array JSON di {slug, goal, after}; slug kebab-case breve; goal autonomo e completo;
"after" = array degli slug degli incarichi PREREQUISITO (dipendenze forti: cio' che deve esistere prima),
[] se indipendente — e indipendente e' quasi sempre la risposta giusta: un "after" di troppo mette in
fila lavoro che poteva andare in parallelo. Niente prosa, niente markdown.`;

export async function decomposeKingdom(opts: {
  readonly harness: Harness;
  readonly goal: string;
  readonly signal: AbortSignal;
  readonly max?: number;
}): Promise<CastleSpec[]> {
  const { harness, goal, signal } = opts;
  const max = Math.max(2, opts.max ?? 6);
  const resolved = harness.providers.resolve(harness.config.model);
  if (!resolved) return [];
  const user = `Obiettivo:\n${goal}\n\nScomponilo in al massimo ${max} incarichi INDIPENDENTI.\n` +
    `Rispondi SOLO con un array JSON di oggetti {"slug","goal"}: slug breve in kebab-case (max 24 char), ` +
    `goal autonomo e completo (una frase eseguibile). Niente prosa, niente markdown, solo l'array JSON.`;
  const res = await resolved.provider.complete({
    system: DECOMPOSE_SYSTEM,
    messages: [{ role: "user", content: [{ type: "text", text: user }] }],
    tools: [],
    model: resolved.modelId,
    maxTokens: harness.config.maxTokens,
    signal,
    sessionId: `decompose-${harness.session.id}`,
  });
  const parsed = parseCastlesJson(res.text);
  if (parsed.length) return parsed.slice(0, max);
  return [{ slug: "c1", goal }];
}

function parseCastlesJson(text: string): CastleSpec[] {
  const m = /\[[\s\S]*\]/.exec(text);
  if (!m) return [];
  let raw: unknown;
  try {
    raw = JSON.parse(m[0]);
  } catch {
    return [];
  }
  if (!Array.isArray(raw)) return [];
  const out: CastleSpec[] = [];
  const seen = new Set<string>();
  raw.forEach((item, i) => {
    if (!item || typeof item !== "object") return;
    const o = item as Record<string, unknown>;
    const goal = typeof o["goal"] === "string" ? o["goal"].trim() : "";
    if (!goal) return;
    let slug = (typeof o["slug"] === "string" ? o["slug"] : `c${i + 1}`)
      .toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 24) || `c${i + 1}`;
    while (seen.has(slug)) slug = `${slug}-${i + 1}`;
    seen.add(slug);
    const after = Array.isArray(o["after"])
      ? (o["after"] as unknown[]).map(String).map((s) => s.trim()).filter(Boolean)
      : [];
    const list = (value: unknown): string[] => Array.isArray(value)
      ? value.map(String).map((entry) => entry.trim()).filter(Boolean).slice(0, 64)
      : [];
    const toolsRaw = o["tools"] && typeof o["tools"] === "object" && !Array.isArray(o["tools"])
      ? o["tools"] as Record<string, unknown>
      : null;
    const allow = list(toolsRaw?.["allow"]);
    const deny = list(toolsRaw?.["deny"]);
    const effort = ["low", "medium", "high", "max"].includes(String(o["effort"] ?? "").toLowerCase())
      ? String(o["effort"]).toLowerCase()
      : "";
    out.push({
      slug,
      goal,
      ...(after.length ? { after } : {}),
      ...(typeof o["parent"] === "string" && o["parent"].trim() ? { parent: o["parent"].trim().slice(0, 80) } : {}),
      ...(typeof o["role"] === "string" && o["role"].trim() ? { role: o["role"].trim().slice(0, 80) } : {}),
      ...(typeof o["model"] === "string" && o["model"].trim() ? { model: o["model"].trim().slice(0, 180) } : {}),
      ...(effort ? { effort } : {}),
      ...(typeof o["instructions"] === "string" && o["instructions"].trim()
        ? { instructions: o["instructions"].trim().slice(0, 12_000) }
        : {}),
      ...(allow.length || deny.length
        ? { tools: { ...(allow.length ? { allow } : {}), ...(deny.length ? { deny } : {}) } }
        : {}),
    });
  });
  const slugs = new Set(out.map((c) => c.slug));
  return out.map((c) => {
    const dep = (c.after ?? []).filter((a) => a !== c.slug && slugs.has(a));
    if (dep.length) return { ...c, after: dep };
    const { after: _after, ...rest } = c;
    return rest;
  });
}

export interface FinalizeVassalWorktreeOptions {
  readonly host?: HookHost;
  readonly rewindParents?: readonly RewindReference[];
  readonly root: string;
  readonly base: string;
  readonly branch: string;
  readonly dir: string;
  readonly report: VassalReport;
  readonly signal?: AbortSignal;
}

export async function finalizeVassalWorktree(
  opts: FinalizeVassalWorktreeOptions,
): Promise<VassalReport> {
  const { root, base, branch, dir, report, signal } = opts;
  const committed = await commitAll(dir, `team(${report.slug}): lavoro del collaboratore`, signal);

  if (!committed.ok) {
    const note = `${committed.note}; merge non eseguito; ramo ${branch} e worktree ${dir} conservati`;
    return recoveryReport(report, branch, dir, "commit-failed", note, true, true, {
      ok: false,
      conflict: false,
      integrated: false,
      note,
    });
  }

  if (!report.ok) {
    const saved = committed.committed ? "lavoro parziale committato" : "ramo gia' pulito";
    const note = `collaboratore fallito; ${saved}; verifica manuale richiesta prima del merge; ramo ${branch} e worktree ${dir} conservati`;
    return recoveryReport(report, branch, dir, "vassal-failed", note, false, true, {
      ok: false,
      conflict: false,
      integrated: false,
      note,
    });
  }

  const changes = opts.rewindParents?.length ? await runGit(root, ["diff", "--name-status", "--no-renames", "-z", base, branch], signal) : undefined;
  if (changes && changes.code !== 0) throw new Error("Impossibile acquisire l’elenco dei file per il checkpoint prima del merge");
  const paths = changes?.stdout.split("\0").filter((_part, index) => index % 2 === 1).filter(Boolean).map(path => resolve(root, path)) ?? [], parentStores = (opts.rewindParents ?? []).map(reference => RewindStore.attach(reference));
  for (const store of parentStores) for (const path of paths) if (store.includes(path)) store.before(path);
  const merged = await mergeBack(root, base, branch, `merge team(${report.slug}) in ${base}`, signal);
  for (const store of parentStores) for (const path of paths) if (store.includes(path)) store.after(path);
  if (!merged.ok) {
    const note = `${merged.note}; ramo ${branch} e worktree ${dir} conservati`;
    return recoveryReport(report, branch, dir, "merge-failed", note, false, true, { ...merged, note });
  }

  const removed = opts.host ? await removeHookWorktree(root, dir, opts.host, signal ?? new AbortController().signal) : await removeWorktree(root, dir, signal);
  if (removed.code !== 0) {
    const detail = gitResultDetail(removed);
    const note = `merge verificato in ${base}, ma rimozione worktree fallita: ${detail}; ramo ${branch} e worktree ${dir} conservati`;
    return recoveryReport(report, branch, dir, "cleanup-failed", note, false, false, { ...merged, note });
  }

  const deleted = await deleteBranch(root, branch, signal);
  if (deleted.code !== 0) {
    const detail = gitResultDetail(deleted);
    const note = `merge verificato e worktree rimosso, ma eliminazione ramo fallita: ${detail}; ramo ${branch} conservato`;
    return recoveryReport(report, branch, undefined, "cleanup-failed", note, false, false, { ...merged, note });
  }

  return { ...report, branch, merge: merged };
}

function recoveryReport(
  report: VassalReport,
  branch: string,
  worktree: string | undefined,
  reason: WorktreeRecoveryReason,
  note: string,
  commitRequired: boolean,
  mergeRequired: boolean,
  merge: MergeResult,
): VassalReport {
  const error = report.error ? `${report.error}; ${note}` : note;
  const recovery: WorktreeRecovery = {
    reason,
    ...(worktree ? { worktree } : {}),
    commitRequired,
    mergeRequired,
    note,
  };
  return {
    ...report,
    ok: false,
    error,
    branch,
    ...(worktree ? { worktree } : {}),
    merge,
    recovery,
  };
}

function gitResultDetail(result: { readonly code: number; readonly stdout: string; readonly stderr: string }): string {
  return (result.stderr || result.stdout || `uscita ${result.code}`).trim().slice(0, 360);
}

export async function runKingdomWarm(opts: KingdomWarmOptions): Promise<VassalReport[]> {
  opts={...opts,delegation:opts.delegation??delegationContext(opts.harness.env??process.env)};
  const { harness, kingdomId, signal, onNotice } = opts;
  const castles=opts.castles.map(trackAgentStart);
  const directorySources=new Map(castles.map(castle=>[castle.slug,agentDirectory(castle.cwd,{cwd:harness.config.cwd,fsRoots:harness.fsRoots,executionTarget:harness.executionTarget})]));
  const env = process.env;
  validateTeamGraph(castles);

  const explicitWorktree = castles.some(castle => castle.isolation === "worktree");
  const wantWt = explicitWorktree || (opts.worktree ?? worktreeMode(env));
  const gitRoot = wantWt ? await repoRoot(directorySources.get(castles[0]?.slug??"")??harness.config.cwd) : null;
  const custom=wantWt&&!gitRoot&&!!harness.host?.hasHandlers('lifecycle');
  const root=gitRoot??(custom?harness.config.cwd:null);
  const base = gitRoot ? await resolveBaseBranch(gitRoot, env, opts.baseBranch) : custom?'hook':null;
  if (explicitWorktree && (!root || !base)) throw new Error("Il sub agent richiede un worktree, ma il repository Git o un hook WorktreeCreate non è disponibile");
  const useWt = Boolean(root && base);
  const directoryOffsets=new Map<string,string>();
  if(useWt)for(const castle of castles){
    const cwd=directorySources.get(castle.slug)!;
    directoryOffsets.set(castle.slug,custom?customWorktreeDirectoryOffset(root!,cwd):await worktreeDirectoryOffset(root!,cwd,base!,signal));
  }
  const wt = new Map<string, { dir: string; branch: string;backend:'git'|'hook' }>();
  const setupFailures = new Map<string, { dir: string; branch: string; note: string }>();
  if (useWt) {
    const dirs = worktreeDir(kingdomId, castles[0]?.slug ?? "castello");
    const approved = await opts.confirm(
      custom?'hook worktree':"git worktree",
      custom?`${castles.length} workspace isolati creati da WorktreeCreate sotto ${dirs}; sorgente ${root}. I risultati saranno conservati per integrazione manuale, senza merge o cancellazioni automatiche.`:
      `${castles.length} worktree isolati da "${base}" (un ramo ${vassalBranchName(kingdomId, "<gruppo>")} per gruppo), `
      + `sotto ${dirs.slice(0, dirs.lastIndexOf(sep) + 1) || dirs}; merge seriali nel ramo base al completamento\nRepository: ${root}`,
    );
    if (!approved) {
      return castles.map((c) => {c.onAgentStart?.({error:"worktree isolati non autorizzati"});return ({
        slug: c.slug,
        ok: false,
        summary: "",
        rooms: 0,
        error: "worktree isolati non autorizzati: piano non avviato. Per lavorare senza isolamento, nella stessa working dir, riavvia con TALOS_KINGDOM_WORKTREE=0",
      });});
    }
    onNotice?.(custom?'workspace isolati tramite hook · risultati conservati per integrazione manuale':`worktree isolati · ramo base "${base}" · merge a fine corsa`);
    for (const c of castles) {
      if (signal.aborted) break;
      if(c.startSignal?.aborted)continue;
      const setupSignal=c.startSignal?AbortSignal.any([signal,c.startSignal]):signal;
      const branch = vassalBranchName(kingdomId, c.slug);
      const dir = worktreeDir(kingdomId, c.slug);
      const r = harness.host ? await createHookWorktree({ root: root!, dir, branch, base: base!, signal:setupSignal, host: harness.host, confirm: opts.confirm,backend:custom?'hook':'git' }) : { ...await addWorktree(root!, dir, branch, base!, setupSignal), dir };
      if (r.code === 0) wt.set(c.slug, { dir: r.dir, branch,backend:custom?'hook':'git' });
      else {
        const detail = gitResultDetail(r);
        const note = `worktree non creato: ${detail}; nessun collaboratore avviato in working dir condivisa; eventuale ramo/worktree preesistente lasciato intatto`;
        setupFailures.set(c.slug, { dir: r.dir, branch, note });
        onNotice?.(`[${c.slug}] ${note}`);
      }
    }
  } else if (wantWt) {
    onNotice?.(root
      ? "nessun ramo base (HEAD staccato?): niente worktree, modalita' condivisa + commit unico finale"
      : "non e' un repo git: niente worktree, modalita' condivisa + commit unico finale");
  }

  const requestedLimit = Math.max(1, opts.concurrency ?? warmConcurrency(env));
  const aree = disjointAreas(castles, harness.config.cwd);
  const limit = requestedLimit;
  if (!useWt && castles.length > 1 && !aree.disjoint) {
    onNotice?.(`Coordinamento nella stessa cartella: ${aree.detail}. `
      + "Gli incarichi con aree sovrapposte o mancanti vengono serializzati; dichiara l'area "
      + "per eseguire contemporaneamente i lavori indipendenti.");
  }
  const peers = castles.map((c) => c.slug);
  const handoffs = new Map<string, VassalReport>();
  const executeMember = async (castle: CastleSpec, i: number): Promise<VassalReport> => {
      const setupFailure = setupFailures.get(castle.slug);
      if (setupFailure) {
        const hasWorktree = existsSync(setupFailure.dir);
        return {
          slug: castle.slug,
          ok: false,
          summary: "",
          rooms: 0,
          error: setupFailure.note,
          ...(!custom?{branch:setupFailure.branch}:{}),
          ...(hasWorktree ? { worktree: setupFailure.dir } : {}),
          merge: { ok: false, conflict: false, integrated: false, note: setupFailure.note },
          recovery: {
            reason: "setup-failed",
            ...(hasWorktree ? { worktree: setupFailure.dir } : {}),
            commitRequired: false,
            mergeRequired: false,
            note: setupFailure.note,
          },
        };
      }
      const w = wt.get(castle.slug);
      const workerPool = Array.isArray(harness.config.workerModelPool)
        ? harness.config.workerModelPool : undefined;
      const requested = castle.model?.trim() || "";
      const selected = requested&&requested!=="inherit" ? auxiliaryModel(harness.providers,harness.config.model,requested) : (workerPool && workerPool.length
        ? workerPool[i % workerPool.length]!
        : harness.config.model);
      if (workerPool && (!workerPool.length || !workerPool.includes(selected))) {
        return {
          slug: castle.slug,
          ok: false,
          summary: "",
          rooms: 0,
          model: selected,
          ...(castle.role ? { role: castle.role } : {}),
          parent: castle.parent ?? "orchestratore",
          error: workerPool.length
            ? `modello collaboratore non autorizzato: ${selected}`
            : "nessun modello collaboratore autorizzato dall'utente",
        };
      }
      const resolved = harness.providers.resolve(selected);
      if (!resolved) {
        return {
          slug: castle.slug,
          ok: false,
          summary: "",
          rooms: 0,
          model: selected,
          ...(castle.role ? { role: castle.role } : {}),
          parent: castle.parent ?? "orchestratore",
          error: `modello non configurato: ${selected}`,
        };
      }
      return runVassal(opts, resolved.provider, resolved.modelId, selected, castle, peers, {
        cwd: w?isolatedAgentDirectory(w.dir,directoryOffsets.get(castle.slug)??""):undefined,
        worktreeRoot:w?.dir,sourceRoot:root??undefined,
        isolated: Boolean(w),
        backend:w?.backend,
        base: base ?? undefined,
      }, (castle.after ?? []).map((slug) => handoffs.get(slug)!).filter(Boolean));
  };
  let integration: Promise<unknown> = Promise.resolve();
  const integrate = <T>(action: () => Promise<T>): Promise<T> => {
    const next = integration.then(action);
    integration = next.catch(() => undefined);
    return next;
  };
  const reports = await scheduleTeam<VassalReport>({
    members: castles, concurrency: limit, signal,
    compatible: (left, right) => useWt || disjointAreas([left, right], harness.config.cwd).disjoint,
    failure: (castle, error) => {
      const w = wt.get(castle.slug);
      return { slug: castle.slug, ok: false, summary: "", rooms: 0, error,
        ...(w ? { ...(w.backend==='git'?{branch:w.branch}:{}), workspaceBackend:w.backend,worktree: w.dir, recovery: {
          reason: "vassal-failed", worktree: w.dir, commitRequired: false, mergeRequired: false,
          note: `${error}; worktree non eseguito conservato in ${w.dir}`,
        } } : {}),
      };
    },
    run: async (castle, index) => {
      castle.startSignal?.throwIfAborted();
      const w = wt.get(castle.slug);
      if (w?.backend==='git' && castle.after?.length) {
        const synced = await integrate(() => runGit(w.dir, ["merge", "--ff-only", base!], signal));
        if (synced.code !== 0) throw new Error(`impossibile acquisire i prerequisiti in ${w.dir}: ${gitResultDetail(synced)}`);
      }
      opts.onMemberState?.(castle.slug, "running");
      const report = await reportAgent(opts.harness.tools.middleware, await executeMember(castle, index),
        { subagentType: castle.role, parent: castle.parent, stopped: signal.aborted }, signal);
      if (!w || signal.aborted) return report;
      if(w.backend==='hook'){
        const note=`Workspace hook conservato in ${w.dir}; integrazione manuale richiesta, nessun merge Git o cleanup automatico.`;
        onNotice?.(`[${castle.slug}] ${note}`);
        return {...report,workspaceBackend:'hook',worktree:w.dir,summary:report.summary+'\n'+note,
          recovery:{reason:'custom-backend',worktree:w.dir,commitRequired:false,mergeRequired:false,note}};
      }
      const finalized = await integrate(() => signal.aborted ? Promise.resolve(report) : finalizeVassalWorktree({
        root: root!, base: base!, branch: w.branch, dir: w.dir, report, signal, rewindParents: castle.rewindParents, host: harness.host,
      }));
      onNotice?.(finalized.merge?.ok ? `[${castle.slug}] merge verificato in ${base}; cleanup completato`
        : `[${castle.slug}] integrazione sospesa: ${finalized.recovery?.note ?? finalized.error ?? "errore"}`);
      return finalized;
    },
    settled: (castle, report) => {
      if(!report.ok)castle.onAgentStart?.({error:report.error??"Avvio agente fallito"});
      handoffs.set(castle.slug, report);
      opts.onMemberState?.(castle.slug, report.ok ? "completed" : "failed", report);
    },
  });

  if (signal.aborted) {
    onNotice?.("swarm arrestato; nessun merge ulteriore del lavoro parziale");
    return castles.map((castle, index) => {
      const report = reports[index];
      const w = wt.get(castle.slug);
      const note = w
        ? `arrestato prima del completamento; worktree conservato in ${w.dir}`
        : "arrestato prima dell'avvio";
      if (report) {
        if (report.merge?.ok) return report;
        return w ? {
          ...report,
          ok: false,
          error: report.error || note,
          ...(w.backend==='git'?{branch:w.branch}:{}),workspaceBackend:w.backend,
          worktree: w.dir,
          recovery: {
            reason: "vassal-failed" as const,
            worktree: w.dir,
            commitRequired: w.backend==='git',
            mergeRequired: w.backend==='git',
            note,
          },
        } : report;
      }
      return {
        slug: castle.slug,
        ok: false,
        summary: "",
        rooms: 0,
        model: castle.model?.trim() || harness.config.model,
        role: castle.role?.trim() || "collaboratore",
        parent: castle.parent?.trim() || "orchestratore",
        ...(castle.castle ? { workstreamId: castle.castle } : {}),
        ...(castle.tasks?.length ? { taskRefs: [...castle.tasks] } : {}),
        error: note,
        ...(w ? {
          ...(w.backend==='git'?{branch:w.branch}:{}),workspaceBackend:w.backend,
          worktree: w.dir,
          recovery: {
            reason: "vassal-failed" as const,
            worktree: w.dir,
            commitRequired: w.backend==='git',
            mergeRequired: w.backend==='git',
            note,
          },
        } : {}),
      };
    });
  }

  return reports;
}

function vassalSteer(
  self: string,
  peers: readonly string[],
  after: readonly string[],
  identity: { role: string; parent: string },
  git: { isolated: boolean; base?: string;backend?:'git'|'hook' },
  mandateBlock: string,
): string {
  const others = peers.filter((p) => p !== self);
  const gitDef = git.backend==='hook'
    ? `@git[isolato]: lavori in un workspace privato creato da un hook. Usa PATH RELATIVI e conserva gli artefatti. Non presumere Git, non inizializzare repository e non eseguire commit/merge/cleanup automatici. Il chiamante integrera' i risultati con il proprio backend.`
    :git.isolated
    ? `@git[isolato]: lavori in una working dir TUA (worktree) su un ramo TUO; usa PATH RELATIVI; committa il tuo lavoro qui (git add/commit liberi). Chi ti ha ingaggiato fara' il merge del tuo ramo in "${git.base ?? "base"}". NON cambiare ramo/checkout/reset, NON toccare altri worktree.`
    : `@git[condiviso]: NON eseguire git che modifica (add/commit/push/pull/reset/checkout/stash/clean): condividi la STESSA working dir con gli altri, vi sovrascrivereste; modifica SOLO i file, il commit avviene UNA volta sola alla fine fuori dallo swarm (git status/diff sono ok)`;
  const gitRel = git.backend==='hook'?`@R4: @ruolo[collaboratore] -> @git[isolato] [ workspace hook, artefatti da consegnare ]`:git.isolated
    ? `@R4: @ruolo[collaboratore] -> @git[isolato]  [ committa sul tuo ramo, path relativi ]`
    : `@R4: @ruolo[collaboratore] -> @git[condiviso]  [ niente git che muta, solo edit dei file ]`;
  const gitOut = git.backend==='hook'?`consegna i risultati e indica i file nel workspace hook; l'integrazione resta al chiamante.`:git.isolated
    ? `committa il tuo lavoro sul TUO ramo (il merge lo fa chi ti ha ingaggiato).`
    : `NIENTE git che modifica.`;
  return `[COLLABORATORE ${self}]
INDICE
1 = ruolo
2 = dipendenze
3 = cooperazione
4 = confine

DEFINIZIONI
@ruolo[collaboratore]: id=${self}, ruolo=${identity.role}, parent=${identity.parent}, peer=[${others.join(", ") || "nessuno"}]
@dipendenze[after]: ${after.length ? after.join(", ") : "nessuna (parti subito)"}
@cooperazione[annuncio]: all'avvio usa team_say(to="${identity.parent}") per confermare task e piano breve; durante il lavoro annuncia milestone; alla fine invia esito e file toccati
@cooperazione[ascolto]: team_inbox REGOLARMENTE — dopo ogni passaggio, non solo se dipendi da qualcuno: chi ti scrive puo' averti risparmiato un lavoro sbagliato, o aspettare una tua risposta
@cooperazione[attesa]: team_wait(from/contains) solo se non hai altro di utile da fare; se puoi andare avanti su un altro pezzo, vai avanti
@cooperazione[info]: tieni informato chi dipende da te, e rispondi a chi ti chiede qualcosa: un messaggio senza risposta blocca chi l'ha mandato
@cooperazione[scoperte]: se scopri qualcosa che cambia il lavoro di un altro (un file che non e' dove sembrava, un'assunzione che non regge) diglielo SUBITO con team_say, prima che ci sbatta anche lui
@confine[regola]: resta nel tuo incarico, non duplicare il lavoro altrui
${gitDef}

RELAZIONI
@R1: @cooperazione[ascolto] -> @cooperazione[scoperte]  [ si lavora insieme, non in parallelo silenzioso ]
@R2: @ruolo[collaboratore] -> @cooperazione[annuncio]  [ sblocca gli altri annunciando ]
@R3: @ruolo[collaboratore] -> @confine[regola]  [ niente sovrapposizioni ]
${gitRel}

OUTPUT: esegui il tuo incarico cooperando con gli altri (annuncia/ascolta/aspetta), resta nel confine, ${gitOut}

${mandateBlock ? `${mandateBlock}\n\n` : ""}OBIETTIVO_ATTIVITA
`;
}

const MAX_UNITS = 16;

function resolveMandate(sessionDir: string, planStoreId: string, castle: CastleSpec): CastleMandate | null {
  if (!castle.castle) return null;
  const store = GobidGroupPlanStore.open(sessionDir, planStoreId, { strict: true });
  const plan = store.castle(castle.castle);
  if (!plan) throw new Error(`gruppo assegnato non trovato: ${castle.castle}`);
  for (const ref of castle.tasks ?? []) {
    if (!plan.tasks.some((task) => task.id.toLowerCase() === ref.toLowerCase() || String(task.bit) === ref)) {
      throw new Error(`attivita assegnata non trovata: ${castle.castle}/${ref}`);
    }
  }
  const mandate = mandateFor(store, castle.castle, castle.tasks);
  if (!mandate) throw new Error(`nessun task aperto nel gruppo assegnato: ${castle.castle}`);
  return mandate;
}

function unitGoal(goal: string, files?: readonly string[], skills?: readonly string[]): string {
  const hints = [
    files?.length ? `file: ${files.join(", ")}` : "",
    skills?.length ? `skill: ${skills.join(", ")}` : "",
  ].filter(Boolean).join(" · ");
  return hints ? `${goal}\n(${hints})` : goal;
}

function toUnits(specs: readonly SpawnAgentSpec[], mandate: CastleMandate | null): TaskUnit[] {
  const rooms = new Map((mandate?.rooms ?? []).map((room) => [room.ref.toLowerCase(), room]));
  const built: TaskUnit[] = [];
  const seen = new Set<string>();
  for (const spec of specs.slice(0, MAX_UNITS)) {
    const raw = String(spec.slug ?? "").trim();
    if (!raw) continue;
    const room = rooms.get(raw.toLowerCase());
    const id = room ? room.ref : raw;
    if (seen.has(id.toLowerCase())) continue;
    const goal = String(spec.goal ?? "").trim() || room?.title || "";
    if (!goal) continue;
    seen.add(id.toLowerCase());
    built.push({
      id,
      goal: room ? unitGoal(goal, room.files, room.skills) : goal,
      assignment: { ...spec, ...(room && !spec.area?.length && room.files?.length ? { area: room.files } : {}) },
      ...(spec.after?.length ? { deps: [...spec.after] } : {}),
      ...(room?.weight ? { weight: room.weight } : {}),
    });
  }
  const ids = new Map(built.map((unit) => [unit.id.toLowerCase(), unit.id]));
  return built.map((unit) => {
    const deps = (unit.deps ?? [])
      .map((dep) => ids.get(String(dep).trim().toLowerCase()) ?? dep);
    const { deps: _drop, ...rest } = unit;
    return deps.length ? { ...rest, deps: [...new Set(deps)] } : rest;
  });
}

function subTeamSpawner(
  opts: KingdomWarmOptions,
  castle: CastleSpec,
  mandate: CastleMandate | null,
  iso: { cwd?: string; isolated: boolean },
  planStoreId: string,
): (specs: readonly SpawnAgentSpec[]) => Promise<string> {
  return async (specs) => {
    const units = toUnits(specs, mandate);
    if (!units.length) return "team non avviato: nessuna unita' con un task riconoscibile";
    try {
      const report = await launchGranularKingdom({
        harness: opts.harness,
        kingdomId: opts.kingdomId,
        retainSessions: opts.retainSessions,
        castleSlug: castle.slug,
        units,
        signal: opts.signal,
        confirm: opts.confirm,
        ask: opts.ask,
        concurrency: granularConcurrency(process.env),
        onEvent: (id, event) => opts.onEvent?.(`${castle.slug}/${id}`, event),
        onNotice: (text) => opts.onNotice?.(`[${castle.slug}] ${text}`),
        ...(iso.cwd ? { cwd: iso.cwd } : {}),
        isolated: iso.isolated,
        planStoreId,
        ...(opts.fileCoordination ? { fileCoordination: opts.fileCoordination } : {}),
        depth: 2,
        maxDepth: Number.isInteger(Number(process.env["TALOS_KINGDOM_MAX_DEPTH"]))
          ? Math.max(1, Math.min(5, Number(process.env["TALOS_KINGDOM_MAX_DEPTH"])))
          : 3,
        ...(mandate ? { markCastle: mandate.castle } : {}),
      });
      return formatGranularReport(report);
    } catch (err) {
      return `team non avviato: ${(err as Error).message}`;
    }
  };
}

async function runVassal(
  opts: KingdomWarmOptions,
  provider: Provider,
  modelId: string,
  displayModel: string,
  castle: CastleSpec,
  peers: readonly string[],
  iso: { cwd?: string; isolated: boolean; base?: string;worktreeRoot?:string;sourceRoot?:string;backend?:'git'|'hook' },
  prerequisites: readonly VassalReport[] = [],
): Promise<VassalReport> {
  const { harness, kingdomId, signal: parentSignal, confirm, onEvent } = opts;
  const pluginPath = harness.plugins?.environment?.().PATH;
  const workerEnv = createWorkerEnvironment(cloneRuntimeEnvironment(harness.env ?? process.env, pluginPath ? { PATH: pluginPath } : {}));
  let controller = new AbortController();
  const signal = controller.signal;
  const runtimeController = new AbortController(), runtimeSignal = AbortSignal.any([parentSignal, runtimeController.signal]);
  runtimeSignal.throwIfAborted();
  castle.startSignal?.throwIfAborted();
  const cancelStartup=()=>{runtimeController.abort(castle.startSignal?.reason);controller.abort(castle.startSignal?.reason);};
  castle.startSignal?.addEventListener('abort',cancelStartup,{once:true});
  const resumeId = opts.resumeSessions?.[castle.slug];
  const session = resumeId ? await Session.loadAsync(harness.config.sessionDir, resumeId, { cold: true, signal: runtimeSignal })
    : Session.create(harness.config.sessionDir, `${kingdomId}-${castle.slug}`);
  const effort: TalosEffort = ["none", "minimal", "low", "medium", "high", "xhigh", "max"].includes(String(castle.effort ?? "").toLowerCase())
    ? String(castle.effort).toLowerCase() as TalosEffort
    : "";
  const planStoreId = harness.config.planStoreId ?? harness.session?.id ?? kingdomId;
  const mandate = resolveMandate(harness.config.sessionDir, planStoreId, castle);
  let runConfig: PiConfig = {
    ...harness.config,
    model: modelId,
    ...(castle.systemPrompt?{system:castle.systemPrompt}:{}),
    ...(effort ? { effort } : {}),
    contextSources:{memoryFiles:harness.config.contextSources?.memoryFiles??[],agents:castle.instructions||castle.systemPrompt?[{agentType:castle.role??castle.slug,source:castle.spawnedBy?"plugin":"runtime",text:(castle.systemPrompt??castle.instructions)!}]:[]},
    roomStoreId: kingdomId,
    roomNamespace: castle.slug,
    planStoreId,
    ...(mandate ? { planCastle: mandate.castle, planTasks: mandate.rooms.map((room) => room.ref) } : {}),
    ...(iso.cwd ? { cwd: iso.cwd } : castle.cwd !== undefined ? { cwd: agentDirectory(castle.cwd, {cwd:harness.config.cwd,fsRoots:harness.fsRoots,executionTarget:harness.executionTarget}) } : {}),
  };
  const binding = createWorkerInbox();
  const inbox = binding.inbox;
  const workerTools = harness.tools.scoped(workerToolScope(castle.tools));
  let workerRoots = iso.worktreeRoot&&iso.sourceRoot?isolatedAgentRoots(iso.sourceRoot,iso.worktreeRoot,harness.config.cwd,harness.fsRoots??[]):castle.cwd !== undefined ? [...new Set([harness.config.cwd, ...(harness.fsRoots ?? [])])] : harness.fsRoots?.slice();
  const workerFilePolicy = iso.worktreeRoot && iso.sourceRoot ? isolatedFilePolicy(iso.sourceRoot, iso.worktreeRoot, harness.filePolicy) : harness.filePolicy;
  const inheritedMcp = Object.fromEntries(Object.entries({ ...harness.mcp?.configurations(), ...harness.plugins?.mcp.configurations() })
    .map(([name, config]) => [name, { ...config, ...(config.command ? { cwd: config.cwd ?? harness.config.cwd } : {}) }]));
  const scopedRuntime = await prepareAgentRuntime(castle, castle.role ?? castle.slug, runConfig, workerTools, harness.skills ?? [], {
    cwd: runConfig.cwd, env: workerEnv, tools: workerTools, signal: runtimeSignal, sessionId: session.id,
    sessionDir: runConfig.sessionDir, memoryDir: runConfig.memoryDir, confirm, ask: opts.ask, fsRoots: workerRoots, filePolicy: workerFilePolicy,
    guardToolCall: call => { guardPermissionMode(harness.config.permMode, call); if (permissionDecision(loadPermissionRules(harness.env ?? process.env, runConfig.cwd, harness.projectTrusted, harness.session), call, runConfig.cwd, harness.env ?? process.env) === "deny") throw new Error("Azione negata da una regola dei permessi"); },
    permissionDecision: call => permissionDecision(loadPermissionRules(harness.env ?? process.env, runConfig.cwd, harness.projectTrusted, harness.session), call, runConfig.cwd, harness.env ?? process.env),
  }, { inheritedMcp, warn: message => onEvent?.(castle.slug, { type: "status", label: message }), parentMode: () => harness.config.permMode, review: (action, detail, signal) => reviewPermission({ provider: trackSessionUsage(provider, runConfig.sessionDir, session.id, event => onEvent?.(castle.slug, event), "auxiliary"), model: modelId, cwd: runConfig.cwd, action, detail, history: session.history(), goal: castle.goal, signal, env: harness.env ?? process.env }) });
  runConfig = scopedRuntime.config;
  for (const name of ["team_say", "team_inbox", "team_wait", "team_report", "gobidgroup_status"]) workerTools.promote(name);
  const hookEvaluator: import("../hooks/bind.js").HookBindingOptions["evaluate"] = (hook, payload, signal) => {
    const resolved = hook.model && hook.model !== "inherit" ? harness.providers.resolve(hook.model) : { provider, modelId };
    if (!resolved) throw new Error("Modello hook del sub agent non disponibile");
    return evaluateHook(hook, payload, { provider: resolved.provider, model: resolved.modelId, tools: workerTools, cwd: runConfig.cwd, env: workerEnv, signal });
  };
  const hookBindings = [...(harness.hooks?.bindings() ?? []), ...(harness.plugins?.hookBindings() ?? []), ...permittedHooks(harness.env ?? process.env, castle.hooks ?? []).map(hook => ({ hook, options: {
      root: runConfig.cwd, data: runConfig.sessionDir, cwd: runConfig.cwd, env: workerEnv,
      options: {}, signal: runtimeSignal, context: () => ({ session_id: session.id }), evaluate: hookEvaluator,
    } }))];
  const workerHookBindings = hookBindings.map(binding => {
    const explicit = (binding.hook as { readonly env?: Readonly<Record<string, string>> }).env ?? {};
    return { ...binding, options: { ...binding.options, env: runtimeEnvironmentView(workerEnv, explicit) } };
  });
  let hookScope: Awaited<ReturnType<typeof scopedHookHost>>;
  const skillCatalog = workerSkillCatalog(harness.skills ?? [], { cwd: runConfig.cwd, env: workerEnv, projectTrusted: harness.projectTrusted });
  const sessionEffects = new SessionStartEffects({ cwd: () => runConfig.cwd, roots: () => workerRoots ?? [],
    session: () => session.id, empty: () => !session.head, reloadSkills: () => skillCatalog.reload(),
    host: { hasHandlers: event => hookScope.host.hasHandlers(event), emit: (event, payload) => hookScope.host.emit(event, payload) } });
  try { hookScope = await scopedHookHost(undefined, workerHookBindings, runtimeSignal, { session_id: session.id }, runConfig.cwd, {
    setSessionName: name => session.setName(name), onSessionStart: (result, context, signal) => sessionEffects.apply(result, context, signal),
  }); }
  catch (error) { sessionEffects.close(); scopedRuntime.close(); runtimeController.abort(); throw error; }
  const releasePluginVersions = harness.plugins?.retainVersions?.() ?? (() => {});
  let commandClient: WorkerCommandClient | undefined;
  const nested=nestedAgentSpawner({context:opts.delegation!,signal:runtimeSignal,turnSignal:()=>controller.signal,kingdomId,slug:castle.slug,
    harness:()=>({...harness,session,config:{...runConfig,model:provider.id+"/"+modelId,permMode:scopedRuntime.config.permMode},env:workerEnv,tools:workerTools,fsRoots:workerRoots??[],skills:skillCatalog.current()??harness.skills,workspaceSession:undefined}),
    confirm:scopedRuntime.confirm,ask:opts.ask,sink:event=>onEvent?.(castle.slug,event)});
  const spawnKingdom:NonNullable<ToolContext['spawnKingdom']>=Object.assign((specs:readonly SpawnAgentSpec[],options?:import('../core/types.js').SpawnKingdomOptions)=>{
    if(options?.kingdomId||specs.some(spec=>spec.onAgentStart))return nested.spawn(specs,options);
    return subTeamSpawner({...opts,signal:controller.signal,harness:{...harness,session,config:runConfig,env:workerEnv,tools:workerTools,fsRoots:workerRoots??[],skills:skillCatalog.current()??harness.skills}},castle,mandate,iso,planStoreId)(specs);
  },{supportsStarted:true,supportsNested:true});
  const extensionFactory = workerExtensionFactory({spawnKingdom,kingdom:{id:kingdomId,self:castle.slug,isolated:iso.isolated,peers}, notice:text=>sink({type:"status",category:"context",label:text}), commandClient: () => commandClient, config: () => ({ ...runConfig, permMode: scopedRuntime.config.permMode }), roots: () => workerRoots,
    session, tools: workerTools, host: hookScope.host, signal: runtimeSignal, trusted: harness.projectTrusted, env: workerEnv,
    confirm: scopedRuntime.confirm, ask: opts.ask, guard: call => { scopedRuntime.guard(call); if (!workerTools.get(call.name)) throw new Error("Tool fuori dallo scope del sub agent"); },
    commit: (next, signal) => deps.permissionState!.commit(next, signal), filePolicy: workerFilePolicy, executionTarget: harness.executionTarget });
  const deps: AgentDeps = {
    createExtensionToolContext: extensionFactory,
    provider,
    projectTrusted: harness.projectTrusted,
    tools: workerTools,
    session,
    get config() { return { ...runConfig, permMode: scopedRuntime.config.permMode }; },
    env: workerEnv,
    get fsRoots() { return workerRoots; },
    ...(workerFilePolicy ? { filePolicy: workerFilePolicy } : {}),
    ...(harness.editor && !iso.isolated ? { editor: harness.editor } : {}),
    executionTarget: harness.executionTarget,
    defaultShell: resolveShell("true").shell,
    confirm: scopedRuntime.confirm,
    ask: opts.ask,
    host: hookScope.host,
    currentSkills: () => skillCatalog.current(),
    mcpInstructions: () => [...harness.mcp?.instructions() ?? [], ...harness.plugins?.mcp.instructions() ?? [], ...scopedRuntime.mcpInstructions()],
    permissionState: {
      sessionId: session.id,
      get: () => ({ mode: scopedRuntime.config.permMode, roots: workerRoots ?? [] }),
      commit: async (next: import("../hooks/permission-state.js").PermissionState, signal: AbortSignal) => {
        signal.throwIfAborted();
        const before = workerRoots;
        await scopedRuntime.updateRoots(next.roots, signal);
        const previousBlock = workspaceSystemBlock(runConfig.cwd, before ?? []), nextBlock = workspaceSystemBlock(runConfig.cwd, next.roots);
        const system = previousBlock ? runConfig.system.replace(previousBlock, nextBlock) : runConfig.system + (nextBlock ? "\n\n" + nextBlock : "");
        workerRoots = [...next.roots]; sessionEffects.revalidate();
        scopedRuntime.setPermissionMode(next.mode);
        runConfig = { ...runConfig, system, permMode: scopedRuntime.config.permMode };
      },
    },
    actorType: castle.role ?? "general-purpose",
    rewindParents: castle.rewindParents,
    budget: harness.providers.budget,
    maxTurns: castle.maxTurns ?? workerStepCap(harness.env), guardToolCall: (call: import("../core/types.js").ToolCallPart) => { scopedRuntime.guard(call); if (!workerTools.get(call.name)) throw new Error("Tool fuori dallo scope del sub agent"); },
    evaluateHook: hookEvaluator,
    resolveSkillModel: (model: string) => harness.providers.resolve(model) ?? undefined,
    inbox,
    ...(opts.fileCoordination ? {
      fileCoordination: withFileActor(
        opts.fileCoordination,
        fileActor(`${opts.fileCoordination.actor.id}:${castle.slug}`, castle.slug, "subagent"),
      ),
    } : {}),
    spawnKingdom,
    kingdom: { id: kingdomId, self: castle.slug, isolated: iso.isolated, peers },
  };

  let summary = "";
  const artifacts = new Map<string, ArtifactReference>();
  const reportArtifacts = (): readonly ArtifactReference[] => {
    const store = ToolOutputStore.open(harness.config.sessionDir, kingdomId);
    const entry = store.put("report-" + session.id, castle.slug + " report", summary.trim());
    if (entry?.sha256) artifacts.set(kingdomId + ":" + entry.id, { id: entry.id, scope: kingdomId, name: entry.name, sha256: entry.sha256, chars: entry.chars });
    return [...artifacts.values()];
  };
  let runError = "";
  let completed = false;
  const sink = (event: AgentEvent): void => {
    if (event.type === "tool_result") {
      const ref = artifactReference(event.result);
      if (ref) {
        artifacts.set(ref.scope + ":" + ref.id, ref);
        if (artifacts.size > 64) artifacts.delete(artifacts.keys().next().value!);
      }
    }
    if (event.type === "text") summary += event.delta;
    if (event.type === "error") runError = event.message;
    if (event.type === "done") completed = true;
    onEvent?.(castle.slug, event);
  };

  if (harness.host) commandClient = createWorkerCommandClient({ host: harness.host, hooks: hookScope.host, session,
    config: () => ({ ...runConfig, permMode: scopedRuntime.config.permMode }), env: workerEnv,
    skills: () => skillCatalog.current() ?? harness.skills ?? [],
    prompts: () => [...[...harness.mcp?.prompts() ?? [], ...harness.plugins?.mcp.prompts() ?? []].filter(prompt =>
      !castle.mcpServers || Object.hasOwn(castle.mcpServers, prompt.server) && castle.mcpServers[prompt.server] === null), ...scopedRuntime.prompts() ?? []],
    signal: runtimeSignal, stopped: () => controller.signal.aborted, roots: () => workerRoots, filePolicy: workerFilePolicy, trusted: harness.projectTrusted,
    run: (text, origin, commandSignal, prepared, accepted) => {
      const config = { ...runConfig, permMode: scopedRuntime.config.permMode };
      return runTurn({ ...deps, config: { ...config, system: config.system + (prepared?.inspection.context ? "\n[HOOK_CONTEXT]\n" + prepared.inspection.context : "") },
        promptOrigin: origin, onPromptAccepted: accepted, ...(prepared ? { promptAlreadyChecked: true, skill: prepared.skill, mcpPrompt: prepared.mcpPrompt } : {}) }, text, sink, commandSignal);
    } });

  const worker = createWorkerSession({ kingdomId, slug: castle.slug, sessionId: session.id, goal: castle.goal,
    parentSessionId:harness.session?.id??kingdomId,appendContext:extensionFactory,
    pendingWork:()=>nested.pending>0,
    onTurnFinished:()=>{opts.onWorkerComplete?.(castle.slug,{ok:completed&&!runError&&!controller.signal.aborted,summary:summary.trim(),...(runError?{error:runError}:controller.signal.aborted?{error:"collaboratore arrestato"}:{})});summary="";runError="";completed=false;},
    parentSignal, controller, binding, deps, sink, commands: commandClient, retain: !iso.isolated ? opts.retainSessions ?? false : false,
    onClose: () => { runtimeController.abort(); sessionEffects.close(); hookScope.close(); releasePluginVersions(); monitors.stopSession(session.id); void terminalManager.closeSession(session.id); scopedRuntime.close(); castle.onAgentClose?.(); },
    onController: next => { controller = next; } });
  try {
    const role = castle.role?.trim() || "collaboratore";
    sink({ type: "kingdom", phase: "session", kingdomId, sessionId: session.id,
      slug: castle.slug, state: "spawned", goal: castle.goal, at: Date.now() });
    const parent = castle.parent?.trim() || "orchestratore";
    const instructions = (castle.area?.length ? `\nAREA_ASSEGNATA: ${castle.area.join(", ")}. Coordina modifiche fuori area prima di eseguirle.\n` : "") + (castle.instructions?.trim()
      ? `\nISTRUZIONI_AGGIUNTIVE\n${castle.instructions.trim()}\n\n`
      : "\n");
    const goal = castle.goal?.trim() || (mandate ? mandateGoal(mandate) : "");
    const input = resumeId ? `[Nuovo messaggio da ${parent}]\n${goal}` : vassalSteer(
      castle.slug,
      peers,
      castle.after ?? [],
      { role, parent },
      { isolated: iso.isolated, base: iso.base,backend:iso.backend },
      mandate ? formatMandate(mandate, true) : "",
    ) + instructions + (prerequisites.length ? "\nPREREQUISITI_COMPLETATI (risultati da verificare)\n"
      + prerequisites.map((report) => `[${report.slug}] task=${(report.taskRefs ?? []).join(",")}\n`
        + (report.artifacts ?? []).slice(-4).map((ref) => `output_page id="${ref.id}" scope="${ref.scope}" sha256=${ref.sha256}`).join("\n")
        + "\n" + report.summary.slice(0, 1600)).join("\n").slice(0, 10000) + "\n\n" : "") + goal;
    runtimeSignal.throwIfAborted();castle.startSignal?.throwIfAborted();
    castle.startSignal?.removeEventListener('abort',cancelStartup);
    castle.onAgentStart?.({agentId:castle.slug,sessionId:session.id,model:provider.id+'/'+modelId});
    await runTurn(deps, input, sink, signal);
    await commandClient?.drain(signal);
    const rooms = countCastleRooms(harness.config.sessionDir, kingdomId, castle.slug);
    const completion = mandateCompletion(harness.config.sessionDir, planStoreId, mandate);
    const ok = !signal.aborted && !runError && completed && completion.ok;
    return {
      slug: castle.slug,
      ok,
      summary: summary.trim(),
      artifacts: reportArtifacts(),
      rooms,
      model: displayModel,
      role,
      parent,
      ...(castle.castle ? { workstreamId: castle.castle } : {}),
      ...(castle.tasks?.length
        ? { taskRefs: [...castle.tasks] }
        : mandate?.rooms.length ? { taskRefs: mandate.rooms.map((room) => room.ref) } : {}),
      ...(!ok ? {
        error: signal.aborted
          ? "collaboratore arrestato"
          : runError || completion.error || "task non completato",
      } : {}),
    };
  } catch (err) {
    return {
      slug: castle.slug,
      ok: false,
      summary: summary.trim(),
      artifacts: reportArtifacts(),
      rooms: 0,
      model: displayModel,
      role: castle.role?.trim() || "collaboratore",
      parent: castle.parent?.trim() || "orchestratore",
      ...(castle.castle ? { workstreamId: castle.castle } : {}),
      ...(castle.tasks?.length ? { taskRefs: [...castle.tasks] } : {}),
      error: (err as Error).message,
    };
  } finally {
    worker.finish();
  }
}

function mandateCompletion(
  sessionDir: string,
  planStoreId: string,
  mandate: CastleMandate | null,
): { readonly ok: boolean; readonly error?: string } {
  if (!mandate) return { ok: true };
  try {
    const current = GobidGroupPlanStore.open(sessionDir, planStoreId).castle(mandate.castle);
    if (!current) return { ok: false, error: `gruppo ${mandate.castle} non piu' disponibile` };
    const refs = new Set(mandate.rooms.map((room) => room.ref.toLowerCase()));
    const assigned = current.tasks.filter((task) => refs.has(task.id.toLowerCase()));
    const failed = assigned.filter((task) => task.status === "failed");
    const suspended = assigned.filter((task) => task.status === "suspended");
    const open = assigned.filter((task) => !["completed", "failed", "suspended"].includes(task.status));
    if (failed.length) {
      return { ok: false, error: `task falliti: ${failed.map((task) => task.id).join(", ")}` };
    }
    if (suspended.length && !open.length) {
      return { ok: false, error: `task sospesi: ${suspended.map((task) => `${task.id} (${task.evidence?.at(-1) ?? "motivo non indicato"})`).join(", ")}` };
    }
    if (assigned.length !== refs.size || open.length) {
      const pending = open.map((task) => `${task.id} (${task.status})`);
      return {
        ok: false,
        error: `task non conclusi: ${pending.length ? pending.join(", ") : "assegnazione incompleta"}`,
      };
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, error: `verifica task fallita: ${(err as Error).message}` };
  }
}

function countCastleRooms(sessionDir: string, kingdomId: string, slug: string): number {
  try {
    const mem = RoomMemory.open(sessionDir, kingdomId);
    return mem.all().filter((r) => r.level === 0 && r.room.startsWith(`${slug}-`)).length;
  } catch {
    return 0;
  }
}
