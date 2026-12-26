import { createHash } from "node:crypto";
import { delimiter, isAbsolute } from "node:path";
import { envSwitch } from "./saved-switch.js";
import type { CliArgs } from "./cli-args.js";

export type ResumeLaunch = Pick<CliArgs, "pluginUrls" | "extensionFlags">;
export interface ResumeContext {
  readonly sessionId: string;
  readonly cwd: string;
  readonly launchCwd: string;
  readonly roots: readonly string[];
  readonly env: NodeJS.ProcessEnv;
  readonly userEnv: NodeJS.ProcessEnv;
  readonly launch?: ResumeLaunch;
}

const MAX_BYTES = 2048, MAX_ELEMENTS = 64;
const UNPORTABLE = ["TALOS_CONFIG_DIR", "TALOS_HOME", "TALOS_SESSION_DIR", "TALOS_NO_GLOBAL_CONFIG", "TALOS_SANDBOX", "TALOS_SANDBOX_NETWORK", "TALOS_CONFINE_FS",
  "TALOS_BLOCK_WRITES_OUTSIDE_WORKSPACE", "TALOS_BLOCK_READS_OUTSIDE_WORKSPACE", "TALOS_DISABLE_WEB_FETCH", "TALOS_BYPASS_LEVEL",
  "TALOS_MANAGED_PERMISSIONS", "TALOS_MANAGED_MODS", "TALOS_COMPUTER_USE", "TALOS_COMPUTER_USE_CONSENT", "TALOS_BROWSER", "TALOS_COMMIT_SECRET_CHECK", "TALOS_TOOL_PROFILE", "TALOS_SKILL_COMMANDS"];
const SESSION = /^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/;
const LISTS = [["TALOS_SKILLS", "--skill"], ["TALOS_PROMPT_TEMPLATES", "--prompt-template"], ["TALOS_EXCLUDE_TOOLS", "--exclude-tools"], ["TALOS_TOOLS", "--tools"]] as const;
const VALUES = [["TALOS_CONFIG", "--config"], ["TALOS_AGENT", "--agent"], ["TALOS_LIMIT_TURNS", "--max-turns"], ["TALOS_LIMIT_TOKENS", "--max-tokens"], ["TALOS_LIMIT_COST", "--max-cost"]] as const;

const listed = (value: string | undefined, separator: string): readonly string[] => (value ?? "").split(separator).map(item => item.trim()).filter(Boolean);

export function resumeCommand(context: ResumeContext): readonly string[] | undefined {
  const { env, userEnv, launch } = context;
  if (UNPORTABLE.some(name => userEnv[name]) || userEnv["TALOS_PERM_MODE"] && userEnv["TALOS_PERM_MODE"] !== "bypassPermissions") return undefined;
  if (env["TALOS_SYSTEM_PROMPT"] !== userEnv["TALOS_SYSTEM_PROMPT"] || env["TALOS_SYSTEM_APPEND"] !== userEnv["TALOS_SYSTEM_APPEND"]) return undefined;
  if (launch?.pluginUrls.length || launch?.extensionFlags.length || !isAbsolute(context.launchCwd) || !SESSION.test(context.sessionId)) return undefined;
  const pairs = [
    ...VALUES.flatMap(([name, flag]) => env[name] ? [[flag, env[name]!]] : []),
    ...LISTS.flatMap(([name, flag]) => listed(env[name], ",").map(value => [flag, value])),
    ...listed(env["TALOS_PLUGIN_DIRS"], delimiter).map(value => ["--plugin-dir", value]),
    ...context.roots.filter(root => root !== context.cwd).map(value => ["--add-dir", value]),
  ];
  if (pairs.some(([, value]) => value!.startsWith("-"))) return undefined;
  return ["talos", "--resume", context.sessionId, ...(context.cwd === context.launchCwd ? [] : ["--cwd", context.cwd]),
    ...(env["TALOS_NO_SKILLS"] === "1" ? ["--no-skills"] : []), ...(envSwitch(env["TALOS_SAFE_MODE"]) ? ["--safe-mode"] : []), ...(envSwitch(env["TALOS_OFFLINE"]) ? ["--offline"] : []),
    ...(env["TALOS_DEFAULT_TRUST"] === "deny" ? ["--no-approve"] : []), ...pairs.flat()];
}

const encoded = (value: string): string => Buffer.from(value, "utf8").toString("base64");

function report(token: string, pid: number, seconds: number, rest: string): string {
  const body = `pid=${pid}:time=${seconds}:${rest}`;
  return `\x1b]7577;${body}:mac=${createHash("sha256").update(`${body}:${token}`).digest("hex")}\x1b\\`;
}

export function resumeClear(token: string, pid: number, seconds: number): string {
  return report(token, pid, seconds, "clear=1");
}

export function resumeReport(token: string, pid: number, seconds: number, argv: readonly string[], cwd?: string): string | undefined {
  const texts = [...argv, ...(cwd === undefined ? [] : [cwd])];
  if (!argv[0] || argv.length > MAX_ELEMENTS || texts.some(text => /[\x00-\x1f\x7f-\x9f]/.test(text) || Buffer.from(text, "utf8").toString("utf8") !== text)) return undefined;
  const sequence = report(token, pid, seconds, `argv=${argv.map(encoded).join(",")}${cwd === undefined ? "" : `:cwd=${encoded(cwd)}`}`);
  return Buffer.byteLength(sequence) <= MAX_BYTES ? sequence : undefined;
}

export interface ProgramResumeOptions {
  readonly token: string | undefined;
  readonly write: (text: string) => void;
  readonly command: () => { readonly argv: readonly string[] | undefined; readonly cwd: string } | undefined;
  readonly pid?: number;
  readonly now?: () => number;
}

export class ProgramResume {
  private last = "";
  constructor(private readonly options: ProgramResumeOptions) {}

  update(): void {
    const { token } = this.options;
    if (!token) return;
    const next = this.options.command(), key = next?.argv ? JSON.stringify([next.argv, next.cwd]) : "";
    if (key === this.last) return;
    this.last = key;
    this.send(token, next?.argv, next?.cwd);
  }

  close(): void {
    const { token } = this.options;
    if (token && this.last) this.send(token);
    this.last = "";
  }

  private send(token: string, argv?: readonly string[], cwd?: string): void {
    const pid = this.options.pid ?? process.pid, seconds = Math.floor((this.options.now ?? Date.now)() / 1000);
    this.options.write(argv && resumeReport(token, pid, seconds, argv, cwd) || resumeClear(token, pid, seconds));
  }
}
