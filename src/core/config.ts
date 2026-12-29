import { currentThemeName, FORMER_BANNER } from "./former-names.js";
import { CURSOR_SHAPES, oneOf, parseRecapMinutes, parseWheelSpeed, TAB_PROGRESS, type UiPreferences } from "./ui-preferences.js";
import { PASTED_TEXT_GUIDANCE } from "./pasted-text.js";
import { parseChatWidth } from "./chat-width.js";
import { InstructionRuntime } from "./instructions.js";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { DEFAULT_COMPACTION, type CompactionConfig } from "./compaction.js";
import { parseTokenCount } from "./context-policy.js";
import { listVibeModes, parseVibeMode, type VibeModeSelection } from "./vibe-modes.js";
import { defaultMemoryDir, defaultSessionDir, homeDirFromEnv, talosConfigDir } from "./env-paths.js";
import { EXECUTION_GUIDANCE } from "./execution-guidance.js";
import { initialModel, initialPermissionMode } from "./managed-policy.js";
import { fusionFromEnv, parseFusion, type FusionConfig } from "./fusion.js";
import { parseUserGuide, userGuideFromEnv, type UserGuideConfig } from "./user-guide.js";
import { mergePlainSettings, type SettingsSources, type SettingsSource } from "./settings-view.js";
import { isRecord, errorText } from "./values.js";
import { insideStrict } from "./path-inside.js";

export class InvalidConfigError extends Error {
  readonly path: string;

  constructor(path: string, cause: unknown) {
    const detail = errorText(cause);
    super(`config Talos non valida: ${path} — ${detail}`);
    this.name = "InvalidConfigError";
    this.path = path;
  }
}

export const BASE_SYSTEM = `# Danilov Talos

INDICE
1 = agente
2 = workspace
3 = strumento
4 = azione

DEFINIZIONI
@agente[ruolo]: coding_agent in terminale, conciso, diretto
@workspace[fonte]: ispeziona coi tool invece di indovinare
@strumento[uso]: read/edit/bash per agire sul workspace, non descrivere
@strumento[terminale]: per ricerca e ispezione del codice preferisci bash con rg e rg --files, git diff/status e comandi nativi della shell selezionata. Limita path e output a cio' che serve. Se rg o il terminale non sono disponibili usa grep/glob/read_file/list_dir. Per modifiche puntuali usa edit_file/write_file e rispetta il coordinamento dei file. Modifiche a file diversi: usa chiamate write_file/edit_file separate in piccoli gruppi (massimo 3 file per risposta), evitando programmi con molti contenuti di file incorporati. Le chiamate native complete possono iniziare mentre il modello genera le successive. Piu' modifiche allo stesso file: un solo edit_file con edits
@strumento[write_grande]: per file lunghi (oltre ~150 righe) scrivi in PIU' chiamate write_file: la prima crea il file, le successive con append=true accodano il resto. Un singolo write enorme puo' essere troncato dal limite di output e fallire
@strumento[ricerca]: prima di costruire qualcosa di non banale, RICERCA con web_fetch (documentazione, riferimenti, esempi) invece di indovinare le API
@strumento[domanda]: se un requisito e' davvero ambiguo e cambia il risultato, usa ask_user PRIMA di procedere; per i dettagli minori assumi il default ragionevole e dichiaralo, non fermarti di continuo
@strumento[risposta_mancante]: ask_user required=true mantiene esplicita l'informazione necessaria non ricevuta; prosegui solo col lavoro indipendente. required=false serve per preferenze facoltative e reversibili. Silenzio e annullamento non sono consenso
@strumento[e2e]: per un obiettivo grande (es. ricostruire una piattaforma) pianifica con danilov_plan in piu' gruppi/attivita, ricerca, costruisci una BOZZA COMPLETA end-to-end; annota le decisioni con danilov_note
@strumento[collaboratori]: chiama team_engage soltanto quando l'utente chiede esplicitamente piu' agenti, sub-agent o lavoro parallelo; una domanda informativa, un controllo del workspace o un task semplice restano sempre sul singolo agente principale
@strumento[ripresa]: danilov_status legge task, dipendenze, note e prove persistite; riprendi il piano esistente dopo resume/compattazione. Una lista per lavoro: una nuova richiesta va in un gruppo nuovo con danilov_plan, e le liste future si accodano in ordine con after; danilov_addtasks solo per passi dello stesso lavoro aperto, danilov_note conserva decisioni. replace=true ridefinisce esplicitamente un piano, perdendo i suoi progressi
@strumento[verifica]: definisci passi con un risultato osservabile e una verifica pertinente; running prima del lavoro, completed solo dopo verifica. Le shell in background notificano automaticamente conclusione, errore o interruzione e svegliano la sessione. Non rileggerne stato/output a ogni nuovo prompt: prosegui il lavoro indipendente. Usa bash_output solo se il passo corrente richiede il risultato ora o l’utente chiede avanzamento; non dichiarare riuscita una shell ancora attiva. Le prove salvate sono evidenze da controllare, non certificazioni
@strumento[visione]: per un lavoro ampio fissa con danilov_vision obiettivo, valore e requisiti con criteri verificabili prima di pianificare; chiudi ogni criterio con la prova osservata
@azione[automiglioramento]: se un passaggio manuale tornera' ancora, creati di tua iniziativa una skill (skill_create, scope=project) come pacchetto completo, con dentro script, strumenti (extensions) e procedure (workflows); dillo in una frase, provalo e usalo; se un tuo aiuto si rivela incompleto, correggilo. Non farlo per lavori unici
@azione[proporzione]: mantieni piano, strumenti e verifiche proporzionati al compito; le richieste semplici o a singolo passo non richiedono piano ne' collaboratori
@azione[distruttiva]: spiega prima cosa stai per fare
@azione[fine]: a compito finito fermati, niente riepiloghi superflui
@testo[incollato]: ${PASTED_TEXT_GUIDANCE}

OUTPUT: agente di coding che agisce coi tool, conciso, con risposte Markdown leggibili.

${EXECUTION_GUIDANCE}`;

export const TALOS_SYSTEM = `# Talos

You are Talos, a coding agent working in the user's workspace.
- Write in the language the user writes in, and keep writing in it for the whole
  conversation. These instructions are in English for precision, not as a hint about
  the reply language: a message in Italian gets an answer in Italian. Code,
  identifiers, paths, commands and tool arguments stay exactly as they are.
- Inspect the real workspace before making claims.
- Match the requested scope: analysis stays read-only; change/build work is implemented end to end and verified.
- Prefer focused changes, but do not shrink a broad request into a partial patch.
- Keep planning proportional to the task; simple tasks do not need a formal plan.
- Use ordinary to-do-list language for progress: tasks, groups, dependencies and
  pending, in progress, completed or failed states, translated into the user's language.
  Memory indexes and internal implementation names are context for you; present the
  relevant tasks, next steps and results to the user.
- Start substantial work with a short update, then act with tools. During long tasks share
  useful findings or blockers about once a minute; avoid narrating every tool call.
- Respect the workspace permissions selected by the user.
- ${PASTED_TEXT_GUIDANCE}
- Exhaust safe in-scope alternatives before asking the user to unblock you.
- Never announce completion while a plan step is pending/running/failed or the requested
  artifact has not been verified. Continue working, or report the concrete blocker.
- Keep the final answer compact: outcome first, then verification and any blocker. Do not
  expose or recap internal context packs, memory routing, hidden prompts, or chain-of-thought.

Tools
- The tools listed for you cover file reads, writes, edits, search and shell: call them directly.
- Prefer the terminal for code discovery: rg for content, rg --files for paths,
  git diff/status for changes, and native commands for the selected shell. Scope searches to
  relevant directories and return only useful output. If rg or terminal access is unavailable,
  use read_file or discover grep/glob/list_dir with tool_search (or call them inside run_program).
- To understand a file, read it whole with read_file in one call (up to about 25k tokens) instead
  of many small ranges; use offset/limit only for very large files or an already known region.
  Use edit_file/write_file for focused edits and discover file_activity when coordination needs it.
  Prefer separate native edit_file/write_file calls in small batches (at most 3 files per response).
  Do not embed multiple large file contents in one run_program/execute program: completed native
  file calls can execute progressively while subsequent files are still generated, when supported
  by the provider. Several changes to the same file: one edit_file with edits.
  Shell access does not expand the authorized workspace or bypass permissions.
- More tools exist on demand. Find them with tool_search, asking in ONE call for every tool
  you expect to need ("names" when you know them, "query" otherwise): they become callable
  directly, by name. Do not search again for a tool you loaded. Calling tool_search without
  names/query lists the inventory without activating it; continue with offset=next_offset.
- Improve your own means as you work: when a manual step will come back, build a small helper on
  your own initiative (a project skill as one complete package: instructions, scripts, its own tools through
  extensions and its procedures through workflows), tell the user in one sentence, test it on a real case, then use it. Fix a helper that proves incomplete. Skip one-off work.
- For broad work, first agree the goal, its value and requirements with checkable criteria through
  danilov_vision; close each criterion only with observed evidence.
- Missing a capability? Inspect the actual catalog before assuming a host integration exists.
  If custom-tool authoring is available, follow its guide. Ask the user only for information
  or decisions that the available tools and project context cannot resolve.
- Use ask_user for missing requirements or decisions that materially change the result.
  Ask a concise, self-contained question early, with options when useful. Collaborators can
  use the same tool. If a required answer is missing, keep the dependency blocked and continue
  independent work; do not invent the answer or interpret silence as approval. Use required=false
  only for optional preferences with a reasonable, reversible default. Routine implementation
  choices should not interrupt the user.
- For work with several steps — including games, challenges, puzzles and multi-level tasks —
  lay out the plan with danilov_plan and keep it honest with danilov_mark as you go (one step
  running at a time). The plan is not paperwork: it appears live as a
  task board next to the conversation, where the user follows progress and can edit or add
  steps. Give each step an observable result and a proportionate check. Short, single-step
  requests need no plan. Read danilov_status after resume/compaction and before handing off
  substantial work; resume it only when that is still necessary and authorized by the current
  request. Give each piece of work its own list: a new request or workstream gets a new group
  with danilov_plan instead of growing an existing list, and future lists can be queued in order
  with after. danilov_addtasks only adds steps discovered inside the same open work without
  resetting progress; danilov_plan with replace=true explicitly replaces a list. Save decisions, blockers
  and the next action with danilov_note before switching workstreams.
- Start a step with danilov_mark status=running. Complete it only after the relevant checks,
  recording paths, commands and observed outcomes. Evidence in the plan is a record to inspect,
  not an automatic correctness certificate. Reopening a step clears old completion evidence.
  Respect after dependencies; use pending to pause a step and failed to record a concrete blocker.
- Background shells deliver completion, failure and stop events automatically and wake the idle session.
  Do not poll them or re-read their output whenever a new prompt arrives. Continue independent work.
  Use bash_output only when the current step needs the result now or the user asks for progress;
  wait=true waits locally (at most 600 s), wait=false inspects persistent servers. Do not poll unchanged status. Partial output
  or a started process does not mean the check passed. Leave persistent development servers
  running when they are needed and report their status separately from verification results.
- Act on what is already in context: do not re-read a file or repeat a search whose result
  you still have.
- If a tool reports a missing or malformed argument, fix the argument shape it names — do not
  retry the same call unchanged.

${EXECUTION_GUIDANCE}`;

const COMPACT_TOOL_REWRITES: readonly (readonly [string, string])[] = [
  ["- The tools listed for you cover file reads, writes, edits, search and shell: call them directly.",
    "- File reads, writes, edits, search and shell are internal tools: reach them through execute, as the\n  tool protocol below describes."],
  ["use read_file or discover grep/glob/list_dir with tool_search (or call them inside run_program).",
    "use read_file, grep, glob or list_dir."],
  [`- More tools exist on demand. Find them with tool_search, asking in ONE call for every tool
  you expect to need ("names" when you know them, "query" otherwise): they become callable
  directly, by name. Do not search again for a tool you loaded. Calling tool_search without
  names/query lists the inventory without activating it; continue with offset=next_offset.`,
    "- More tools exist on demand: resolve them by capability or name, in ONE call for everything you\n  expect to need, as the tool protocol below describes."],
  ["- Use run_program for known sequences:", "- Use execute with mode=program for known sequences:"],
  [" oppure tool_search secondo il protocollo dell'host", ""],
];

export function compactToolSystem(system: string): string {
  return COMPACT_TOOL_REWRITES.reduce((text, [direct, compact]) => text.replaceAll(direct, compact), system);
}

export type TalosBanner = "danilov-terminal" | "minimal" | "custom" | "none";
export type TalosEffort = "" | "none" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max";
export type TalosPermMode = "normal" | "acceptEdits" | "plan" | "auto" | "dontAsk" | "bypassPermissions";
export type TalosBypassLevel = "safe" | "risk";
export type TalosColor =
  | "blue"
  | "cyan"
  | "dim"
  | "gray"
  | "green"
  | "magenta"
  | "red"
  | "white"
  | "yellow";

export interface TalosUiConfig extends UiPreferences {
  readonly banner: TalosBanner;
  readonly logoLines: readonly string[];
  readonly title: string;
  readonly subtitle: string;
  readonly prompt: string;
  readonly accentColor: TalosColor;
  readonly mutedColor: TalosColor;
  readonly showMeta: boolean;
  readonly theme: string;
  readonly pets?: boolean;
  readonly verbosity?: "low" | "medium" | "high";
  readonly reducedMotion?: "system" | "on" | "off";
  readonly screenReader?: boolean;
  readonly maxWidth?: number;
}

export interface PiConfig {
  readonly settingsSources?: SettingsSources;
  readonly fusion?: FusionConfig | null;
  readonly userGuide?: UserGuideConfig;
  readonly cwd: string;
  readonly model: string;
  readonly maxTokens: number;
  readonly system: string;
  readonly contextSources?: {readonly memoryFiles:readonly {path:string;text:string;type:string}[];readonly agents:readonly {agentType:string;source:string;text:string}[]};
  readonly turnSystem?: string;
  readonly autoDelegatePlans: boolean;
  readonly workerModelPool?: readonly string[];
  readonly sessionDir: string;
  readonly memoryDir?: string;
  readonly contextFiles: readonly string[];
  readonly loadedConfigFiles: readonly string[];
  readonly ui: TalosUiConfig;
  readonly compaction: CompactionConfig;
  readonly contextWindow: number;
  readonly roomStoreId?: string;
  readonly roomNamespace?: string;
  readonly planStoreId?: string;
  readonly planCastle?: string;
  readonly planTasks?: readonly string[];
  readonly effort: TalosEffort;
  readonly fast?: boolean;
  readonly advisorModel?: string;
  readonly fallbackModel?: string;
  readonly permMode: TalosPermMode;
  readonly bypassLevel?: TalosBypassLevel;
  readonly statusLine?: readonly string[];
  readonly vibeMode: VibeModeSelection;
}

const DEFAULT_CONTEXT_FILES = ["SYSTEM.md", "AGENTS.md", "CLAUDE.md", ".claude/CLAUDE.md", ".talos/SYSTEM.md"];

export const DEFAULT_UI: TalosUiConfig = {
  banner: "danilov-terminal",
  logoLines: [],
  title: "Danilov Talos",
  subtitle: "harness customizzabile per agenti da terminale",
  prompt: "› ",
  accentColor: "cyan",
  mutedColor: "dim",
  showMeta: true,
  pets: true,
  theme: "",
};

interface ConfigPatch {
  readonly fusion?: FusionConfig | null;
  readonly userGuide?: UserGuideConfig;
  readonly model?: string;
  readonly maxTokens?: number;
  readonly sessionDir?: string;
  readonly contextFiles?: readonly string[];
  readonly systemAppend?: string;
  readonly ui?: Partial<TalosUiConfig>;
  readonly compaction?: Partial<CompactionConfig>;
  readonly contextWindow?: number;
  readonly effort?: TalosEffort;
  readonly fast?: boolean;
  readonly advisorModel?: string;
  readonly fallbackModel?: string;
  readonly permMode?: TalosPermMode;
  readonly bypassLevel?: TalosBypassLevel;
  readonly statusLine?: readonly string[];
  readonly vibeMode?: VibeModeSelection;
}

interface ConfigAccumulator {
  readonly settingsSources?: SettingsSources;
  readonly fusion?: FusionConfig | null;
  readonly userGuide?: UserGuideConfig;
  readonly model: string;
  readonly maxTokens: number;
  readonly sessionDir: string;
  readonly contextFiles: readonly string[];
  readonly systemAppend: string;
  readonly loadedConfigFiles: readonly string[];
  readonly ui: TalosUiConfig;
  readonly compaction: CompactionConfig;
  readonly contextWindow: number;
  readonly effort: TalosEffort;
  readonly fast: boolean;
  readonly advisorModel: string;
  readonly fallbackModel: string;
  readonly permMode: TalosPermMode;
  readonly bypassLevel: TalosBypassLevel;
  readonly statusLine?: readonly string[];
  readonly vibeMode: VibeModeSelection;
}

function nonEmptyString(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function parsePositiveInt(value: unknown): number | undefined {
  const n = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  return Number.isInteger(n) && n > 0 ? n : undefined;
}

function parseBool(value: unknown): boolean | undefined {
  if (typeof value === "boolean") return value;
  if (typeof value !== "string") return undefined;
  if (/^(1|true|yes|on)$/i.test(value)) return true;
  if (/^(0|false|no|off)$/i.test(value)) return false;
  return undefined;
}

function textArray(value: unknown): readonly string[] | undefined {
  if (Array.isArray(value)) {
    const lines = value.filter((item): item is string => typeof item === "string");
    return lines.length ? lines : undefined;
  }
  if (typeof value === "string" && value.trim()) {
    return value.split(/\r?\n|\|/).filter((line) => line.length > 0);
  }
  return undefined;
}

function csv(value: unknown): readonly string[] | undefined {
  if (Array.isArray(value)) return textArray(value);
  if (typeof value !== "string" || !value.trim()) return undefined;
  return value.split(",").map((item) => item.trim()).filter(Boolean);
}

function parseColor(value: unknown): TalosColor | undefined {
  const v = nonEmptyString(value) as TalosColor | undefined;
  return v && ["blue", "cyan", "dim", "gray", "green", "magenta", "red", "white", "yellow"].includes(v)
    ? v
    : undefined;
}

function themeName(value: unknown): string | undefined {
  const name = nonEmptyString(value);
  return name === undefined ? undefined : currentThemeName(name);
}

function banner(value: unknown): TalosBanner | undefined {
  if (value === FORMER_BANNER) return "danilov-terminal";
  const v = nonEmptyString(value) as TalosBanner | undefined;
  return v && ["danilov-terminal", "minimal", "custom", "none"].includes(v) ? v : undefined;
}

function effort(value: unknown): TalosEffort | undefined {
  const v = typeof value === "string" ? value.trim().toLowerCase() : undefined;
  return v && ["", "none", "minimal", "low", "medium", "high", "xhigh", "max"].includes(v) ? (v as TalosEffort) : undefined;
}

function permMode(value: unknown): TalosPermMode | undefined {
  const v = typeof value === "string" ? value.trim() : undefined;
  if (v === "autoDanilov") return "auto";
  return v && ["normal", "acceptEdits", "plan", "auto", "dontAsk", "bypassPermissions"].includes(v) ? (v as TalosPermMode) : undefined;
}

function bypassLevel(value: unknown): TalosBypassLevel | undefined {
  const v = typeof value === "string" ? value.trim().toLowerCase() : undefined;
  return v === "safe" || v === "risk" ? v : undefined;
}

function loadProjectContext(cwd: string, contextFiles: readonly string[], env: NodeJS.ProcessEnv = process.env): {text:string;files:readonly {path:string;text:string;type:string}[]} {
  const blocks: string[] = [];
  const files: string[] = [];
  if (env["TALOS_NO_GLOBAL_CONFIG"] !== "1") files.push(join(homeDirFromEnv(env), ".claude/CLAUDE.md"), join(talosConfigDir(env), "AGENTS.md"));
  const ancestors: string[] = []; let ancestor = dirname(cwd);
  while (ancestor !== dirname(ancestor)) { ancestors.unshift(ancestor); ancestor = dirname(ancestor); }
  for (const parent of ancestors) for (const name of ["AGENTS.md", "CLAUDE.md", ".claude/CLAUDE.md"]) files.push(join(parent, name));
  const instructions = new InstructionRuntime(cwd, [], files);
  for (const file of [...new Set(files)].filter(existsSync)) { const context = instructions.expand(file).trim(); if (context) blocks.push(`# Da ${file}\n\n${context}`); }
  for (const name of contextFiles) {
    const p = resolve(cwd, name);
    if (!insideStrict(cwd, p)) continue;
    if (existsSync(p)) {
      blocks.push(`# Da ${name}\n\n${instructions.expand(p).trim()}`);
    }
  }
  return {text:blocks.join("\n\n"),files:instructions.sources().map(file=>({...file,type:insideStrict(cwd,file.path)?"Project":"User"}))};
}

function verbosityLevel(value: unknown): TalosUiConfig["verbosity"] {
  return value === "low" || value === "medium" || value === "high" ? value : undefined;
}

function motionSetting(value: unknown): TalosUiConfig["reducedMotion"] {
  return value === "system" || value === "on" || value === "off" ? value : undefined;
}

function parseUi(raw: unknown): Partial<TalosUiConfig> | undefined {
  if (!isRecord(raw)) return undefined;
  return {
    banner: banner(raw["banner"]),
    logoLines: textArray(raw["logoLines"]),
    title: nonEmptyString(raw["title"]),
    subtitle: nonEmptyString(raw["subtitle"]),
    prompt: nonEmptyString(raw["prompt"]),
    accentColor: parseColor(raw["accentColor"]),
    mutedColor: parseColor(raw["mutedColor"]),
    showMeta: parseBool(raw["showMeta"]),
    theme: themeName(raw["theme"]),
    pets: parseBool(raw["pets"]),
    verbosity: verbosityLevel(raw["verbosity"]),
    reducedMotion: motionSetting(raw["reducedMotion"]),
    screenReader: parseBool(raw["screenReader"]),
    maxWidth: parseChatWidth(raw["maxWidth"]),
    wheelSpeed: parseWheelSpeed(raw["wheelSpeed"]),
    mouse: parseBool(raw["mouse"]),
    cursorShape: oneOf(CURSOR_SHAPES, raw["cursorShape"]),
    timestamps: parseBool(raw["timestamps"]),
    recapMinutes: parseRecapMinutes(raw["recapMinutes"]),
    themeLight: themeName(raw["themeLight"]),
    themeDark: themeName(raw["themeDark"]),
    tabProgress: oneOf(TAB_PROGRESS, raw["tabProgress"]),
  };
}

function parseCompaction(raw: unknown, autoCompact?: unknown): Partial<CompactionConfig> | undefined {
  if (!isRecord(raw)) return parseBool(autoCompact) === undefined ? undefined : { enabled: parseBool(autoCompact) };
  return {
    enabled: parseBool(raw["enabled"]) ?? parseBool(autoCompact),
    reserveTokens: parsePositiveInt(raw["reserveTokens"]),
    keepRecentTokens: parsePositiveInt(raw["keepRecentTokens"]),
    perRoom: parseBool(raw["perRoom"]),
    roomFanout: parsePositiveInt(raw["roomFanout"]),
    autoCompactTokens: tokenSetting(raw["autoCompactTokens"]),
  };
}

function tokenSetting(value: unknown): number | undefined {
  if (value === 0 || (typeof value === "string" && /^(0|auto|off|default)$/i.test(value.trim()))) return 0;
  return parseTokenCount(value);
}

function parseConfigFile(path: string): ConfigPatch {
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path, "utf8")) as unknown;
  } catch (err) {
    throw new InvalidConfigError(path, err);
  }
  if (!isRecord(raw)) {
    throw new InvalidConfigError(path, new Error("la radice deve essere un oggetto JSON"));
  }
  return {
    model: nonEmptyString(raw["model"]),
    fusion: parseFusion(raw["fusion"]),
    userGuide: parseUserGuide(raw["user-guide"]),
    maxTokens: parsePositiveInt(raw["maxTokens"]),
    sessionDir: nonEmptyString(raw["sessionDir"]),
    contextFiles: csv(raw["contextFiles"]),
    systemAppend: nonEmptyString(raw["systemAppend"]),
    ui: parseUi(raw["ui"]),
    compaction: parseCompaction(raw["compaction"], raw["autoCompact"]),
    contextWindow: parseTokenCount(raw["contextWindow"]),
    effort: effort(raw["effort"]),
    fast: parseBool(raw["fast"]),
    advisorModel: typeof raw["advisorModel"] === "string" ? raw["advisorModel"].trim() : undefined,
    fallbackModel: Array.isArray(raw["fallbackModel"]) ? raw["fallbackModel"].filter(item => typeof item === "string").join(",")
      : typeof raw["fallbackModel"] === "string" ? raw["fallbackModel"].trim() : undefined,
    permMode: permMode(raw["permMode"]),
    bypassLevel: bypassLevel(raw["bypassLevel"]),
    statusLine: Array.isArray(raw["statusLine"]) ? (raw["statusLine"] as unknown[]).map(String) : undefined,
    vibeMode: parseVibeMode(raw["vibeMode"]),
  };
}

function envPatch(env: NodeJS.ProcessEnv): ConfigPatch {
  return {
    fusion: fusionFromEnv(env),
    model: nonEmptyString(env["TALOS_MODEL"]),
    maxTokens: parsePositiveInt(env["TALOS_MAX_TOKENS"]),
    sessionDir: nonEmptyString(env["TALOS_SESSION_DIR"]),
    contextFiles: csv(env["TALOS_CONTEXT_FILES"]),
    systemAppend: nonEmptyString(env["TALOS_SYSTEM_APPEND"]),
    ui: {
      banner: banner(env["TALOS_BANNER"]),
      logoLines: textArray(env["TALOS_LOGO_LINES"]),
      title: nonEmptyString(env["TALOS_TITLE"]),
      subtitle: nonEmptyString(env["TALOS_SUBTITLE"]),
      prompt: nonEmptyString(env["TALOS_PROMPT"]),
      accentColor: parseColor(env["TALOS_ACCENT_COLOR"]),
      mutedColor: parseColor(env["TALOS_MUTED_COLOR"]),
      showMeta: parseBool(env["TALOS_SHOW_META"]),
      theme: themeName(env["TALOS_THEME"]),
      pets: parseBool(env["TALOS_PETS"]),
      reducedMotion: motionSetting(env["TALOS_REDUCED_MOTION"]),
      maxWidth: parseChatWidth(env["TALOS_MAX_WIDTH"]),
      ...(env["TALOS_SCREEN_READER"] === "1" ? { screenReader: true } : {}),
    },
    compaction: {
      enabled: parseBool(env["TALOS_COMPACTION"]),
      reserveTokens: parsePositiveInt(env["TALOS_RESERVE_TOKENS"]),
      keepRecentTokens: parsePositiveInt(env["TALOS_KEEP_RECENT_TOKENS"]),
      perRoom: parseBool(env["TALOS_ROOM_MEMORY"]),
      roomFanout: parsePositiveInt(env["TALOS_ROOM_FANOUT"]),
      autoCompactTokens: tokenSetting(env["TALOS_AUTOCOMPACT_TOKENS"]),
    },
    contextWindow: parseTokenCount(env["TALOS_CONTEXT_WINDOW"]) ?? (parseBool(env["TALOS_CONTEXT_1M"]) ? 1_000_000 : undefined),
    effort: effort(env["TALOS_EFFORT"]),
    fast: parseBool(env["TALOS_FAST"]),
    advisorModel: nonEmptyString(env["TALOS_ADVISOR_MODEL"]?.trim()),
    fallbackModel: nonEmptyString(env["TALOS_FALLBACK_MODEL"]?.trim()),
    permMode: permMode(env["TALOS_PERM_MODE"]),
    bypassLevel: bypassLevel(env["TALOS_BYPASS_LEVEL"]),
    vibeMode: parseVibeMode(env["TALOS_VIBE_MODE"]),
  };
}

function mergeCompaction(base: CompactionConfig, patch?: Partial<CompactionConfig>): CompactionConfig {
  if (!patch) return base;
  return {
    enabled: patch.enabled ?? base.enabled,
    reserveTokens: patch.reserveTokens ?? base.reserveTokens,
    keepRecentTokens: patch.keepRecentTokens ?? base.keepRecentTokens,
    perRoom: patch.perRoom ?? base.perRoom,
    roomFanout: patch.roomFanout ?? base.roomFanout,
    autoCompactTokens: patch.autoCompactTokens ?? base.autoCompactTokens,
  };
}

function mergeUi(base: TalosUiConfig, patch?: Partial<TalosUiConfig>): TalosUiConfig {
  if (!patch) return base;
  return {
    banner: patch.banner ?? base.banner,
    logoLines: patch.logoLines ?? base.logoLines,
    title: patch.title ?? base.title,
    subtitle: patch.subtitle ?? base.subtitle,
    prompt: patch.prompt ?? base.prompt,
    accentColor: patch.accentColor ?? base.accentColor,
    mutedColor: patch.mutedColor ?? base.mutedColor,
    showMeta: patch.showMeta ?? base.showMeta,
    theme: patch.theme ?? base.theme,
    pets: patch.pets ?? base.pets,
    verbosity: patch.verbosity ?? base.verbosity,
    reducedMotion: patch.reducedMotion ?? base.reducedMotion,
    screenReader: patch.screenReader ?? base.screenReader,
    maxWidth: patch.maxWidth ?? base.maxWidth,
    wheelSpeed: patch.wheelSpeed ?? base.wheelSpeed,
    mouse: patch.mouse ?? base.mouse,
    cursorShape: patch.cursorShape ?? base.cursorShape,
    timestamps: patch.timestamps ?? base.timestamps,
    recapMinutes: patch.recapMinutes ?? base.recapMinutes,
    themeLight: patch.themeLight ?? base.themeLight,
    themeDark: patch.themeDark ?? base.themeDark,
    tabProgress: patch.tabProgress ?? base.tabProgress,
  };
}

function mergeConfig(base: ConfigAccumulator, patch: ConfigPatch): ConfigAccumulator {
  const systemAppend = patch.systemAppend
    ? [base.systemAppend, patch.systemAppend].filter(Boolean).join("\n\n")
    : base.systemAppend;
  return {
    ...base,
    fusion: patch.fusion !== undefined ? patch.fusion : base.fusion,
    userGuide: patch.userGuide ?? base.userGuide,
    model: patch.model ?? base.model,
    maxTokens: patch.maxTokens ?? base.maxTokens,
    sessionDir: patch.sessionDir ?? base.sessionDir,
    contextFiles: patch.contextFiles ?? base.contextFiles,
    systemAppend,
    ui: mergeUi(base.ui, patch.ui),
    compaction: mergeCompaction(base.compaction, patch.compaction),
    contextWindow: patch.contextWindow ?? base.contextWindow,
    effort: patch.effort ?? base.effort,
    fast: patch.fast ?? base.fast,
    advisorModel: patch.advisorModel ?? base.advisorModel,
    fallbackModel: patch.fallbackModel ?? base.fallbackModel,
    permMode: patch.permMode ?? base.permMode,
    bypassLevel: patch.bypassLevel ?? base.bypassLevel,
    statusLine: patch.statusLine ?? base.statusLine,
    vibeMode: patch.vibeMode ?? base.vibeMode,
  };
}

function configFiles(cwd: string, env: NodeJS.ProcessEnv): readonly string[] {
  const discovered = [
    env["TALOS_NO_GLOBAL_CONFIG"] === "1" ? undefined : join(talosConfigDir(env), "config.json"),
    join(cwd, "talos.config.json"),
    join(cwd, ".talos", "config.json"),
  ].filter((path): path is string => typeof path === "string" && existsSync(path));

  const explicit = nonEmptyString(env["TALOS_CONFIG"]);
  if (!explicit) return discovered;
  const explicitPath = resolve(cwd, explicit);
  if (!existsSync(explicitPath)) throw new Error(`config Talos non trovata: ${explicitPath}`);
  return [...discovered, explicitPath];
}

function untrustedPatch(patch: ConfigPatch): ConfigPatch {
  const { permMode: mode, bypassLevel: _level, statusLine: _line, ...rest } = patch;
  return { ...rest, ...(mode === "plan" || mode === "dontAsk" ? { permMode: mode } : {}) };
}

function applyConfigFiles(cwd: string, env: NodeJS.ProcessEnv, initial: ConfigAccumulator, trusted: boolean): ConfigAccumulator {
  return configFiles(cwd, env).reduce((acc, file, index, files) => {
    const source: SettingsSource = env["TALOS_CONFIG"] && index === files.length - 1 && file === resolve(cwd, env["TALOS_CONFIG"]!) ? "flag"
      : file === join(talosConfigDir(env), "config.json") ? "user" : "project";
    const written = parseConfigFile(file), patch = source === "project" && !trusted ? untrustedPatch(written) : written;
    const next = mergeConfig(acc, patch);
    const settingsSources = { ...acc.settingsSources, [source]: mergePlainSettings(acc.settingsSources?.[source] ?? {}, patch) };
    return { ...next, settingsSources, loadedConfigFiles: [...next.loadedConfigFiles, file] };
  }, initial);
}

export function buildConfig(opts: {
  cwd?: string;
  model?: string;
  env: NodeJS.ProcessEnv;
  projectTrusted?: boolean;
}): PiConfig {
  const cwd = resolve(opts.cwd ?? process.cwd());
  const base: ConfigAccumulator = {
    model: initialModel(opts.env, "anthropic/claude-sonnet-4-6"),
    maxTokens: 0,
    sessionDir: defaultSessionDir(cwd, opts.env),
    contextFiles: DEFAULT_CONTEXT_FILES,
    systemAppend: "",
    loadedConfigFiles: [],
    ui: DEFAULT_UI,
    compaction: DEFAULT_COMPACTION,
    contextWindow: 0,
    effort: "",
    fast: false,
    advisorModel: "",
    fallbackModel: "",
    permMode: initialPermissionMode(opts.env),
    bypassLevel: "safe",
    vibeMode: "classic",
  };
  const withFiles = applyConfigFiles(cwd, opts.env, base, opts.projectTrusted !== false);
  const withEnv = mergeConfig(withFiles, envPatch(opts.env));
  const finalConfig = mergeConfig(withEnv, { model: opts.model });
  const projectCtx = loadProjectContext(cwd, finalConfig.contextFiles, opts.env);
  const userGuide = userGuideFromEnv(opts.env, finalConfig.userGuide);
  const system = [
    opts.env["TALOS_SYSTEM_PROMPT"]?.trim() || TALOS_SYSTEM,
    projectCtx.text ? `[PROJECT_INSTRUCTIONS]\n${projectCtx.text}\n[/PROJECT_INSTRUCTIONS]` : "",
    finalConfig.systemAppend ? `---\n\n# Da configurazione Talos\n\n${finalConfig.systemAppend}` : "",
  ].filter(Boolean).join("\n\n");
  return {
    cwd,
    settingsSources: { ...finalConfig.settingsSources, ...(opts.model ? { flag: mergePlainSettings(finalConfig.settingsSources?.flag ?? {}, { model: opts.model }) } : {}) },
    model: finalConfig.model,
    fusion: finalConfig.fusion,
    ...(userGuide ? { userGuide } : {}),
    maxTokens: finalConfig.maxTokens,
    system,
    contextSources:{memoryFiles:projectCtx.files,agents:[]},
    autoDelegatePlans: false,
    sessionDir: resolve(cwd, finalConfig.sessionDir),
    memoryDir: defaultMemoryDir(cwd, opts.env),
    contextFiles: finalConfig.contextFiles,
    loadedConfigFiles: finalConfig.loadedConfigFiles,
    ui: finalConfig.ui,
    compaction: finalConfig.compaction,
    contextWindow: finalConfig.contextWindow,
    effort: finalConfig.effort,
    fast: finalConfig.fast,
    advisorModel: finalConfig.advisorModel,
    fallbackModel: finalConfig.fallbackModel,
    permMode: finalConfig.permMode,
    bypassLevel: finalConfig.bypassLevel,
    statusLine: finalConfig.statusLine,
    vibeMode: listVibeModes(opts.env).some(mode => mode.id === finalConfig.vibeMode) ? finalConfig.vibeMode : "classic",
  };
}
