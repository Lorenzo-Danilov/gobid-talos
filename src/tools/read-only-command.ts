type Allowed = (args: readonly string[]) => boolean;

const EXPANSION = /[A-Za-z0-9_{(@*#?$!\-[]/;
const SILENCED = /^>{1,2}[ \t]*\/dev\/null(?=[\s|;&]|$)|^>&[12](?=[\s|;&]|$)/;
const LINE_RANGES = /^(?:\d+|\$)(?:,(?:\+?\d+|\$))?p(?:;(?:\d+|\$)(?:,(?:\+?\d+|\$))?p)*$/;

const any: Allowed = () => true;
const flag = (arg: string): boolean => arg.startsWith("-") && arg !== "-";

function without(short: RegExp | undefined, ...long: readonly string[]): Allowed {
  return (args) => args.every((arg) => {
    if (!arg.startsWith("--")) return !(short && flag(arg) && short.test(arg));
    const name = arg.slice(2).split("=")[0]!;
    return !name || !long.some((banned) => banned.startsWith(name));
  });
}

const only = (...allowed: readonly string[]): Allowed => (args) => args.every((arg) => allowed.includes(arg));

const FIND_ACTIONS = /^-(?:exec|execdir|ok|okdir|delete|fprint|fprint0|fprintf|fls)$/;
const gitRead = without(/^-O/, "output", "ext-diff", "textconv", "open-files-in-pager");

const GIT: Readonly<Record<string, Allowed>> = {
  status: gitRead, diff: gitRead, log: gitRead, show: gitRead, grep: gitRead, blame: gitRead, shortlog: gitRead,
  describe: gitRead, "ls-files": gitRead, "ls-tree": gitRead, "rev-parse": gitRead, "rev-list": gitRead,
  "merge-base": gitRead, "cat-file": without(undefined, "textconv", "filters"),
  branch: only("-a", "-r", "-v", "-vv", "--list", "--all", "--remotes", "--show-current"),
  remote: only("-v", "--verbose"),
};

function git(args: readonly string[]): boolean {
  let at = 0;
  while (args[at] === "--no-pager" || args[at] === "-C") at += args[at] === "-C" ? 2 : 1;
  const name = args[at] ?? "";
  return Object.hasOwn(GIT, name) && GIT[name]!(args.slice(at + 1));
}

function sed(args: readonly string[]): boolean {
  const flags = args.filter(flag), rest = args.filter((arg) => !flag(arg));
  return flags.length > 0 && flags.every((arg) => arg === "-n") && LINE_RANGES.test(rest[0] ?? "");
}

const PROGRAMS: Readonly<Record<string, Allowed>> = {
  ls: any, cat: any, head: any, wc: any, pwd: any, echo: any, printf: any, true: any, basename: any, dirname: any,
  realpath: any, readlink: any, stat: any, du: any, df: any, nl: any, cut: any, tr: any, tac: any, diff: any, cmp: any,
  comm: any, jq: any, which: any, md5sum: any, sha256sum: any, grep: any, egrep: any, fgrep: any,
  rg: without(undefined, "pre", "hostname-bin"),
  find: (args) => !args.some((arg) => FIND_ACTIONS.test(arg)),
  tail: without(/^-[a-zA-Z0-9]*[fF]/, "follow", "retry"),
  sort: without(/^-[a-zA-Z0-9]*o/, "output", "compress-program"),
  uniq: (args) => args.every(flag),
  tree: without(/^-[a-zA-Z]*o/),
  file: without(/^-[a-zA-Z]*C/, "compile"),
  sed, git,
};

export function simpleCommands(command: string): readonly (readonly string[])[] | undefined {
  const commands: string[][] = [[]];
  let word: string | undefined, quote: string | undefined;
  const endWord = (): void => { if (word !== undefined) commands.at(-1)!.push(word); word = undefined; };
  for (let at = 0; at < command.length; at++) {
    const char = command[at]!, next = command[at + 1] ?? "";
    if (quote === "'") {
      if (char === "'") quote = undefined; else word += char;
    } else if (quote === '"') {
      if (char === '"') quote = undefined;
      else if (char === "`" || char === "$" && EXPANSION.test(next)) return undefined;
      else if (char === "\\" && next === "\n") return undefined;
      else if (char === "\\" && /["\\$`]/.test(next)) { word += next; at++; }
      else word += char;
    } else if (char === "'" || char === '"') { quote = char; word ??= ""; }
    else if (char === "\\") { if (!next || next === "\n") return undefined; word = (word ?? "") + next; at++; }
    else if (char === " " || char === "\t") endWord();
    else if (char === ">") {
      const silenced = SILENCED.exec(command.slice(at))?.[0];
      if (!silenced || word !== undefined && word !== "1" && word !== "2") return undefined;
      word = undefined;
      at += silenced.length - 1;
    } else if (char === "\n" || char === ";" || char === "|" || char === "&") {
      const pair = next === char && (char === "|" || char === "&");
      if (char === "&" && !pair || char === "|" && next === "&") return undefined;
      endWord();
      commands.push([]);
      if (pair) at++;
    } else if (/[`$<(){}\r]/.test(char) || char === "#" && word === undefined) return undefined;
    else word = (word ?? "") + char;
  }
  if (quote) return undefined;
  endWord();
  return commands.filter((words) => words.length > 0);
}

export function isReadOnlyCommand(command: string): boolean {
  const commands = simpleCommands(command);
  return !!commands?.length && commands.every(([program = "", ...args]) => Object.hasOwn(PROGRAMS, program) && PROGRAMS[program]!(args));
}

export function isReadOnlyShellCall(input: Readonly<Record<string, unknown>>): boolean {
  if (input["background"] === true || input["unsandboxed"] === true || input["vault_env"] !== undefined) return false;
  const shell = input["shell"] ?? "auto";
  if (shell !== "bash" && shell !== "sh" && !(shell === "auto" && process.platform !== "win32")) return false;
  return typeof input["command"] === "string" && isReadOnlyCommand(input["command"]);
}
