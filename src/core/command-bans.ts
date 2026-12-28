import { walkShell, type ShellCall, type ShellWord } from "../tools/shell-walk.js";
import { harmlessSegment, plainSegments } from "./command-segments.js";
import { permissionGlob } from "./permission-glob.js";

export interface CommandReading { readonly text: string; readonly opaque: boolean; readonly altered: boolean }

const RUNNERS = new Set(["env", "sudo", "doas", "command", "exec", "builtin", "eval", "source", ".", "coproc", "!", "sh", "bash", "zsh", "dash", "ash", "ksh", "mksh", "rbash", "fish", "csh", "tcsh",
  "powershell", "pwsh", "cmd", "xargs", "timeout", "nice", "nohup", "time", "stdbuf", "ionice", "watch", "parallel", "setsid", "busybox", "toybox", "flock", "taskset", "chrt", "chroot", "unshare", "nsenter",
  "su", "runuser", "pkexec", "systemd-run", "script", "strace", "ltrace"]);
const INTERPRETER = /^(?:python|perl|ruby|node|nodejs|bun|deno|php|lua|osascript|tclsh)[\d.]*$/;
const INLINE_CODE = /^(?:-[A-Za-z]*[ceEpr]|--eval|--print|eval)(?:=|$)/;
const AWK_COMMAND = /\bsystem\s*\(|\|\s*["&]|["\w)]\s*\|\s*getline/;
const EXECUTING_FIND = new Set(["-exec", "-execdir", "-ok", "-okdir", "-delete"]);
const ASSIGNMENT = /^([A-Za-z_]\w*)\+?=/;
const CHANGES_PROGRAMS = /^(?:PATH|IFS|ENV|BASH_ENV|SHELL|HOME|LD_\w*|DYLD_\w*|GIT_\w*|NODE_OPTIONS|NODE_PATH|PYTHON\w*|PERL5?\w*|RUBY\w*|\w*PAGER|\w*EDITOR|\w*BROWSER)$/;
const WINDOWS_PROGRAM = /\.(?:exe|cmd|bat|com|ps1)$/i;
const MAX_LEADING_OPTIONS = 40;
const fileName = (path: string): string => path.split(/[\\/]/).at(-1)!;
const programName = (path: string): string => fileName(path).replace(WINDOWS_PROGRAM, "");

export function readCommand(command: string): CommandReading {
  const tokens: string[] = [];
  let token = "", quote = "", escape = false, opaque = false;
  for (const char of command) {
    if (escape) { if (char !== "\n") token += char; escape = false; continue; }
    if (char === "\\" && quote !== "'") { escape = true; continue; }
    if (quote) { if (char === quote) quote = ""; else { if (quote === '"' && /[$`]/.test(char)) opaque = true; token += char; } continue; }
    if (char === "'" || char === '"') { quote = char; continue; }
    if (/[;&|><`$()\r\n]/.test(char)) opaque = true;
    if (/\s/.test(char)) { if (token) tokens.push(token); token = ""; } else token += char;
  }
  if (token) tokens.push(token);
  const start = tokens.findIndex(item => !ASSIGNMENT.test(item)), words = start < 0 ? [] : tokens.slice(start), program = programName(words[0] ?? "");
  return { text: words.join(" "), altered: tokens.slice(0, start < 0 ? tokens.length : start).some(item => CHANGES_PROGRAMS.test(ASSIGNMENT.exec(item)![1]!)),
    opaque: opaque || escape || quote !== "" || RUNNERS.has(program) || program === "find" && words.some(item => EXECUTING_FIND.has(item)) };
}

function runsInlineCode(program: string, args: readonly ShellWord[]): boolean {
  if (/^[gmn]?awk$/.test(program)) return args.some(word => AWK_COMMAND.test(word.text));
  if (!INTERPRETER.test(program)) return false;
  const first = args.findIndex(word => !word.text.startsWith("-")), inline = args.findIndex(word => INLINE_CODE.test(word.text));
  return inline >= 0 && (first < 0 || inline <= first + 1);
}

function withoutLeadingOptions(args: readonly string[]): readonly string[] {
  const forms = [args.join(" ")];
  for (let at = 1, value = false; at < args.length && at <= MAX_LEADING_OPTIONS && (args[at - 1]!.startsWith("-") || value); at++) {
    value = args[at - 1]!.startsWith("-");
    forms.push(args.slice(at).join(" "));
  }
  return forms;
}

function callForms(call: ShellCall): readonly string[] {
  const program = programName(call.program);
  return withoutLeadingOptions(call.args.map(word => word.text)).map(rest => rest ? `${program} ${rest}` : program);
}

function windowsShell(shell: unknown, platform: NodeJS.Platform): "cmd" | "powershell" | undefined {
  if (shell === "cmd" || shell === "powershell") return shell;
  return platform === "win32" && (shell === undefined || shell === "auto") ? "cmd" : undefined;
}

function hiddenOnWindows(command: string, shell: "cmd" | "powershell"): boolean {
  return /[\^`]|%[^%\s]+%|![^!\s]+!/.test(command) || /^\s*[@(]/.test(command) || shell === "cmd" && /^\s*[^\s"]*[,;=]/.test(command);
}

function readableChain(command: string): boolean {
  const segments = plainSegments(command);
  return segments !== undefined && segments.length > 0 && segments.every(({ text, piped }) => {
    const reading = readCommand(text), program = programName(reading.text.split(" ")[0] ?? "");
    return !reading.opaque && !reading.altered && harmlessSegment(program, piped) && !INTERPRETER.test(program);
  });
}

export function commandBanned(pattern: string, command: string, shell?: unknown, platform: NodeJS.Platform = process.platform): boolean {
  const windows = windowsShell(shell, platform);
  if (readCommand(command).opaque && (windows !== undefined || !readableChain(command)) || windows && hiddenOnWindows(command, windows)) return true;
  const [banned = "", ...rest] = pattern.replace(/:\*$/, " *").split(" "), foldsCase = windows !== undefined || platform === "darwin" || platform === "win32" || /\.(?:exe|cmd|bat|com)\b/i.test(command);
  const fold = (text: string): string => foldsCase ? text.toLowerCase() : text;
  const patterns = [...new Set([[banned, ...rest], [programName(banned), ...rest]].map(parts => fold(parts.join(" "))))];
  let found = false;
  walkShell(windows ? command.replace(/\\/g, "/") : command, undefined, call => {
    if (found) return;
    const first = call.word;
    if (first && /[*?[{]/.test(first.unquoted) || runsInlineCode(programName(call.program), call.args)) { found = true; return; }
    const forms = callForms(call).map(fold);
    found = patterns.some(item => forms.some(form => permissionGlob(item, form) || item.endsWith(" *") && form === item.slice(0, -2)));
  });
  return found;
}
