import { parseVibeMode, type VibeModeSelection } from "./vibe-modes.js";
import { SessionIdError, validateSessionId } from "./session.js";
import { inItalian } from "./translator.js";
import { EFFORT_LEVELS } from "../providers/model-effort.js";
export { cliHelp } from "./cli-help.js";

export type CliMode = "tui" | "print" | "rpc" | "acp" | "doctor" | "work";

export interface ExtensionFlagArg {
  readonly name: string;
  readonly value?: string;
}

export interface SystemPromptArg { readonly flag: "--system-prompt" | "--system-prompt-file" | "--append-system-prompt" | "--append-system-prompt-file"; readonly value: string }

export interface CliArgs {
  readonly mode: CliMode;
  readonly setup?: "init" | "maintenance";
  readonly initOnly?: boolean;
  readonly model?: string;
  readonly effort?: string;
  readonly advisor?: string;
  readonly fallbackModel?: string;
  readonly cwd?: string;
  readonly addDirs: readonly string[];
  readonly config?: string;
  readonly json: boolean;
  readonly yolo: boolean;
  readonly dev: boolean;
  readonly prompt?: string;
  readonly promptTemplates: readonly string[];
  readonly skills: readonly string[];
  readonly noSkills: boolean;
  readonly safeMode?: boolean;
  readonly pluginDirs: readonly string[];
  readonly pluginUrls: readonly string[];
  readonly approve?: boolean;
  readonly noApprove?: boolean;
  readonly sessionId?: string;
  readonly continueLast?: boolean;
  readonly resumePicker?: boolean;
  readonly name?: string;
  readonly excludeTools: readonly string[];
  readonly tools?: readonly string[];
  readonly vibeMode?: VibeModeSelection;
  readonly help: boolean;
  readonly version: boolean;
  readonly extensionFlags: readonly ExtensionFlagArg[];
  readonly workList?: boolean;
  readonly workScope?: string;
  readonly workVerify?: string;
  readonly workMax?: number;
  readonly maxTurns?: number;
  readonly maxTokens?: number;
  readonly maxCost?: number;
  readonly workMinutes?: number;
  readonly login?: boolean;
  readonly systemPrompts?: readonly SystemPromptArg[];
  readonly files?: readonly string[];
  readonly fork?: boolean;
  readonly offline?: boolean;
  readonly agent?: string;
  readonly worktree?: string;
}

export class CliArgumentError extends Error {
  readonly exitCode = 2;
  constructor(readonly italian: string, readonly english: string, readonly values: Readonly<Record<string, string>> = {}) {
    super(inItalian(italian, english, values));
    this.name = "CliArgumentError";
  }
}

interface MutableArgs {
  mode: CliMode;
  systemPrompts?: SystemPromptArg[];
  files?: string[];
  fork?: boolean;
  offline?: boolean;
  agent?: string;
  worktree?: string;
  login?: boolean;
  workList?: boolean;
  workScope?: string;
  workVerify?: string;
  workMax?: number;
  maxTurns?: number;
  maxTokens?: number;
  maxCost?: number;
  workMinutes?: number;
  setup?: "init" | "maintenance";
  initOnly?: boolean;
  model?: string;
  effort?: string;
  advisor?: string;
  fallbackModel?: string;
  cwd?: string;
  addDirs: string[];
  config?: string;
  json: boolean;
  yolo: boolean;
  dev: boolean;
  prompt?: string;
  promptTemplates: string[];
  skills: string[];
  noSkills: boolean;
  safeMode?: boolean;
  pluginDirs: string[];
  pluginUrls: string[];
  approve?: boolean;
  noApprove?: boolean;
  sessionId?: string;
  continueLast?: boolean;
  resumePicker?: boolean;
  name?: string;
  excludeTools: string[];
  tools?: string[];
  vibeMode?: VibeModeSelection;
  help: boolean;
  version: boolean;
  extensionFlags: ExtensionFlagArg[];
}

export function parseCliArgs(argv: readonly string[]): CliArgs {
  const args: MutableArgs = {
    mode: "tui",
    json: false,
    yolo: false,
    dev: false,
    addDirs: [],
    promptTemplates: [],
    skills: [],
    noSkills: false,
    pluginDirs: [],
    pluginUrls: [],
    excludeTools: [],
    help: false,
    version: false,
    extensionFlags: [],
  };
  const positional: string[] = [];
  let explicitMode: CliMode | null = null;
  let afterDoubleDash = false;

  const requireValue = (index: number, flag: string): string => {
    const value = argv[index + 1];
    if (!value || value.startsWith("-")) throw new CliArgumentError("{flag} richiede un valore", "{flag} needs a value", { flag });
    return value;
  };
  const requireAmount = (index: number, flag: string): number => {
    const raw = Number(requireValue(index, flag));
    if (!Number.isFinite(raw) || raw <= 0) throw new CliArgumentError("{flag} richiede un numero maggiore di zero", "{flag} needs a number greater than zero", { flag });
    return raw;
  };
  const requirePositive = (index: number, flag: string): number => Math.max(1, Math.trunc(requireAmount(index, flag)));
  const setMode = (mode: CliMode, flag: string): void => {
    if (explicitMode && explicitMode !== mode) {
      throw new CliArgumentError("{flag} e la modalità {mode} non possono essere usati insieme", "{flag} and {mode} mode cannot be used together", { flag, mode: explicitMode ?? "" });
    }
    explicitMode = mode;
    args.mode = mode;
  };

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i]!;
    if (afterDoubleDash) {
      positional.push(token);
      continue;
    }
    if (token === "--") {
      afterDoubleDash = true;
      continue;
    }
    switch (token) {
      case "-h":
      case "--help":
        args.help = true;
        break;
      case "-V":
      case "--version":
        args.version = true;
        break;
      case "-p":
      case "--print":
        setMode("print", token);
        break;
      case "--init":
      case "--init-only":
      case "--maintenance": {
        const trigger = token === "--maintenance" ? "maintenance" : "init";
        if (args.setup && (args.setup !== trigger || args.initOnly !== (token === "--init-only"))) throw new CliArgumentError("usa una sola opzione tra --init, --init-only e --maintenance", "use only one of --init, --init-only and --maintenance");
        args.setup = trigger; args.initOnly = token === "--init-only";
        break;
      }
      case "--rpc":
        setMode("rpc", token);
        break;
      case "--acp":
        setMode("acp", token);
        break;
      case "--login":
        args.login = true;
        break;
      case "--doctor":
        setMode("doctor", token);
        break;
      case "--work":
        setMode("work", token);
        break;
      case "--work-list":
        setMode("work", token);
        args.workList = true;
        break;
      case "--work-scope":
        setMode("work", token);
        args.workScope = requireValue(i, token);
        i += 1;
        break;
      case "--work-verify":
        setMode("work", token);
        args.workVerify = requireValue(i, token);
        i += 1;
        break;
      case "--work-max":
        setMode("work", token);
        args.workMax = requirePositive(i, token);
        i += 1;
        break;
      case "--work-minutes":
        setMode("work", token);
        args.workMinutes = requirePositive(i, token);
        i += 1;
        break;
      case "--json":
        args.json = true;
        break;
      case "--yolo":
        args.yolo = true;
        break;
      case "--dev":
        args.dev = true;
        break;
      case "-m":
      case "--model":
        args.model = requireValue(i, token);
        i += 1;
        break;
      case "--fallback-model":
        args.fallbackModel = requireValue(i, token);
        i += 1;
        break;
      case "--effort": {
        const level = requireValue(i, token).trim().toLowerCase();
        if (!EFFORT_LEVELS.some(known => known === level)) throw new CliArgumentError("livello di ragionamento sconosciuto: {name}. Usa uno di questi: {levels}", "unknown reasoning level: {name}. Use one of: {levels}", { name: level, levels: EFFORT_LEVELS.join(", ") });
        args.effort = level;
        i += 1;
        break;
      }
      case "--max-turns":
        args.maxTurns = requirePositive(i, token);
        i += 1;
        break;
      case "--max-tokens":
        args.maxTokens = requirePositive(i, token);
        i += 1;
        break;
      case "--max-cost":
        args.maxCost = requireAmount(i, token);
        i += 1;
        break;
      case "--advisor":
        args.advisor = requireValue(i, token);
        i += 1;
        break;
      case "-C":
      case "--cwd":
        args.cwd = requireValue(i, token);
        i += 1;
        break;
      case "--add-dir":
        args.addDirs.push(requireValue(i, token));
        i += 1;
        break;
      case "--config":
        args.config = requireValue(i, token);
        i += 1;
        break;
      case "--system-prompt":
      case "--system-prompt-file":
      case "--append-system-prompt":
      case "--append-system-prompt-file":
        args.systemPrompts = [...(args.systemPrompts ?? []), { flag: token, value: requireValue(i, token) }];
        i += 1;
        break;
      case "--agent":
        args.agent = requireValue(i, token);
        i += 1;
        break;
      case "--file":
        args.files = [...(args.files ?? []), requireValue(i, token)];
        i += 1;
        break;
      case "--prompt-template":
        args.promptTemplates.push(requireValue(i, token));
        i += 1;
        break;
      case "--skill":
        args.skills.push(requireValue(i, token));
        i += 1;
        break;
      case "--no-skills":
        args.noSkills = true;
        break;
      case "--offline":
        args.offline = true;
        break;
      case "--safe-mode":
        args.safeMode = true;
        break;
      case "--plugin-dir":
        args.pluginDirs.push(requireValue(i, token));
        i += 1;
        break;
      case "--plugin-url":
        args.pluginUrls.push(requireValue(i, token));
        i += 1;
        break;
      case "--approve":
        args.approve = true;
        break;
      case "--no-approve":
        args.noApprove = true;
        break;
      case "--session-id":
        args.sessionId = requireValue(i, token);
        i += 1;
        break;
      case "-c":
      case "--continue":
        args.continueLast = true;
        break;
      case "--resume": {
        const next = argv[i + 1];
        if (next && !next.startsWith("-")) {
          args.sessionId = next;
          i += 1;
        } else {
          args.resumePicker = true;
        }
        break;
      }
      case "-w":
      case "--worktree": {
        const next = argv[i + 1], named = Boolean(next && !next.startsWith("-"));
        args.worktree = named ? next! : "";
        if (named) i += 1;
        break;
      }
      case "--fork":
        args.fork = true;
        break;
      case "--name":
        args.name = requireValue(i, token);
        i += 1;
        break;
      case "--tools":
        args.tools = [...(args.tools ?? []), ...(argv[i + 1] === "" ? [] : requireValue(i, token).split(",").map((value) => value.trim()).filter(Boolean))];
        i += 1;
        break;
      case "--exclude-tools":
        args.excludeTools.push(...requireValue(i, token).split(",").map((value) => value.trim()).filter(Boolean));
        i += 1;
        break;
      case "--vibe":
      case "--mode": {
        const raw = requireValue(i, token);
        const parsed = parseVibeMode(raw);
        if (!parsed) throw new CliArgumentError("profilo di lavoro sconosciuto: {name}", "unknown work profile: {name}", { name: raw });
        args.vibeMode = parsed;
        i += 1;
        break;
      }
      default: {
        if (token.startsWith("--")) {
          const eq = token.indexOf("=");
          args.extensionFlags.push(eq > 2
            ? { name: token.slice(0, eq), value: token.slice(eq + 1) }
            : { name: token });
        } else if (token.startsWith("-")) {
          throw new CliArgumentError("opzione sconosciuta: {name}", "unknown option: {name}", { name: token });
        } else {
          positional.push(token);
        }
      }
    }
  }

  if (args.login) {
    if (explicitMode && explicitMode !== "acp") throw new CliArgumentError("{flag} e la modalità {mode} non possono essere usati insieme", "{flag} and {mode} mode cannot be used together", { flag: "--login", mode: explicitMode });
    args.mode = "tui";
  }
  if (args.help || args.version) return Object.freeze({ ...args });
  if (args.setup && !args.initOnly && args.mode !== "print") throw new CliArgumentError("--init e --maintenance si usano insieme a --print", "--init and --maintenance are used together with --print");
  if (args.initOnly && args.mode !== "tui") throw new CliArgumentError("--init-only si usa da solo, senza altre modalità", "--init-only is used alone, without other modes");
  if (args.sessionId) {
    try {
      args.sessionId = validateSessionId(args.sessionId);
    } catch (err) {
      if (err instanceof SessionIdError) throw new CliArgumentError("id della chat non valido: {reason}", "invalid chat id: {reason}", { reason: err.message });
      throw err;
    }
  }
  if (args.approve && args.noApprove) throw new CliArgumentError("scegli tra --approve e --no-approve: insieme si contraddicono", "choose either --approve or --no-approve: together they conflict");
  if (args.continueLast && (args.sessionId || args.resumePicker)) {
    throw new CliArgumentError("--continue non si usa insieme a --resume o --session-id", "--continue cannot be used with --resume or --session-id");
  }
  if (args.files && args.mode !== "tui" && args.mode !== "print") {
    throw new CliArgumentError("--file si usa con la chat o insieme a --print", "--file is used with the chat or together with --print");
  }
  if (args.fork && !args.sessionId && !args.continueLast) {
    throw new CliArgumentError("--fork copia una chat: aggiungi --continue o --resume con il suo id", "--fork copies a chat: add --continue, or --resume with its id");
  }
  if (args.worktree !== undefined && (args.resumePicker || args.setup || args.mode !== "tui" && args.mode !== "print")) {
    throw new CliArgumentError("--worktree si usa con la chat o con --print, e con --resume serve l'id della chat", "--worktree is used with the chat or with --print, and --resume needs the chat id");
  }
  if (args.resumePicker && args.mode !== "tui") {
    throw new CliArgumentError("--resume senza id mostra l'elenco delle chat: con questa modalità indica l'id", "--resume without an id shows the chat list: with this mode, give the id");
  }
  if (args.json && args.mode === "tui") {
    throw new CliArgumentError("--json si usa insieme a --print, --rpc, --doctor o --work", "--json is used together with --print, --rpc, --doctor or --work");
  }
  if (positional.length) {
    if (args.mode !== "print") {
      throw new CliArgumentError("per passare una richiesta qui aggiungi -p: talos -p \"richiesta\"", "to pass a request here add -p: talos -p \"request\"");
    }
    args.prompt = positional.join(" ");
  }
  return Object.freeze({ ...args });
}
