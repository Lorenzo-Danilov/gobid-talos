import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { resolveWord, walkShell, type ShellCall, type ShellWord } from "./shell-walk.js";

export interface GitTree { readonly top: string; readonly gitDir: string; readonly common: string; readonly branch?: string }

interface GitCall { readonly sub: string; readonly args: readonly ShellWord[]; readonly dir: string | undefined; readonly explicitTree: boolean; readonly overrides: readonly string[] }

const READ_ONLY = new Set(["status", "diff", "log", "show", "grep", "blame", "shortlog", "describe", "ls-files", "ls-tree", "ls-remote", "rev-parse", "rev-list", "merge-base", "cat-file", "for-each-ref", "show-ref", "show-branch", "name-rev", "diff-tree", "diff-index", "diff-files", "help", "version", "var", "check-ignore", "count-objects"]);
const HISTORY_TOOLS = new Set(["update-ref", "filter-branch", "filter-repo", "replace", "fast-import", "gc", "prune", "maintenance", "send-pack", "receive-pack", "fetch-pack"]);
const GLOBAL_VALUES = new Set(["-C", "-c", "--git-dir", "--work-tree", "--namespace", "--config-env", "--exec-path", "--super-prefix"]);
const RISKY_OVERRIDE = /^(?:alias\.|rebase\.updaterefs)/i;
const TREE_VARIABLE = /^GIT_(?:DIR|WORK_TREE|COMMON_DIR)\+?=/;
const LOCAL_REMOTE = /^(?:\.{1,2}(?:\/|$)|\/|~|file:|[A-Za-z]:[\\/])/;
const VALUE_OPTIONS: Readonly<Record<string, RegExp>> = {
  rebase: /^(?:--onto|-s|--strategy|-X|--strategy-option|-x|--exec|-C)$/,
  push: /^(?:-o|--push-option|--receive-pack|--exec|--repo)$/,
  fetch: /^(?:-o|--server-option|--upload-pack|--depth|--deepen|--shallow-since|--shallow-exclude|--refmap|-j|--jobs)$/,
  pull: /^(?:-o|--server-option|--upload-pack|--depth|--deepen|--shallow-since|--shallow-exclude|--refmap|-j|--jobs|-s|--strategy|-X|--strategy-option)$/,
};

const readTrimmed = (path: string): string | undefined => { try { return readFileSync(path, "utf8").trim(); } catch { return undefined; } };
const canonical = (path: string): string => { try { return realpathSync.native(path); } catch { return resolve(path); } };
const inside = (root: string, path: string): boolean => { const rel = relative(root, path); return !isAbsolute(rel) && rel !== ".." && !rel.startsWith(".." + sep); };

export function gitTreeOf(path: string): GitTree | undefined {
  let current = resolve(path);
  while (!existsSync(current) && dirname(current) !== current) current = dirname(current);
  current = canonical(current);
  for (;;) {
    const marker = join(current, ".git");
    if (existsSync(marker)) {
      const pointer = statSync(marker).isFile() ? /^gitdir:\s*(.+)$/m.exec(readTrimmed(marker) ?? "")?.[1] : undefined;
      const gitDir = canonical(pointer ? resolve(current, pointer) : marker), shared = readTrimmed(join(gitDir, "commondir"));
      const branch = /^ref: refs\/heads\/(.+)$/.exec(readTrimmed(join(gitDir, "HEAD")) ?? "")?.[1];
      return { top: current, gitDir, common: canonical(shared ? resolve(gitDir, shared) : gitDir), ...(branch ? { branch } : {}) };
    }
    if (dirname(current) === current) return undefined;
    current = dirname(current);
  }
}

function otherBranch(own: GitTree | undefined, name: string): boolean {
  if (!own || !name || name.startsWith("-")) return false;
  const short = name.replace(/^refs\/heads\//, "").replace(/^heads\//, "");
  if (short === own.branch || short.includes("..")) return false;
  if (existsSync(join(own.common, "reftable"))) return /^[\w./-]+$/.test(short) && short !== "HEAD" && !existsSync(join(own.top, short));
  const loose = join(own.common, "refs", "heads", short);
  return existsSync(loose) && statSync(loose).isFile() || (readTrimmed(join(own.common, "packed-refs")) ?? "").split("\n").some(line => line.endsWith(" refs/heads/" + short));
}

export function gitCall(call: ShellCall, env?: NodeJS.ProcessEnv): GitCall {
  let dir = call.cwd, explicitTree = false, at = 0;
  const overrides: string[] = [];
  for (; at < call.args.length && call.args[at]!.text.startsWith("-"); at++) {
    const text = call.args[at]!.text, name = text.split("=")[0]!, joined = text.includes("=") && name !== "-c";
    const value = GLOBAL_VALUES.has(name) && !joined ? call.args[++at] : undefined;
    if (name === "-C" && value) dir = resolveWord(value, dir, env);
    if (name === "-c" || name === "--config-env") overrides.push(value?.text ?? text.slice(name.length + 1));
    if (name === "--git-dir" || name === "--work-tree") explicitTree = true;
  }
  return { sub: call.args[at]?.text ?? "", args: call.args.slice(at + 1), dir, explicitTree, overrides };
}

const has = (args: readonly string[], short: RegExp, ...long: readonly string[]): boolean =>
  args.some(arg => arg.startsWith("--") ? long.includes(arg.split("=")[0]!) : /^-[A-Za-z]/.test(arg) && short.test(arg.slice(1)));

function positionals(sub: string, args: readonly string[]): readonly string[] {
  const values = VALUE_OPTIONS[sub], out: string[] = [];
  for (let at = 0; at < args.length; at++) {
    if (args[at] === "--") return [...out, ...args.slice(at + 1)];
    if (args[at]!.startsWith("-")) { if (values?.test(args[at]!)) at++; continue; }
    out.push(args[at]!);
  }
  return out;
}

function readsOnly(sub: string, args: readonly string[]): boolean {
  const rest = positionals(sub, args), first = rest[0];
  if (!sub || READ_ONLY.has(sub)) return true;
  if (sub === "branch" || sub === "tag") return !rest.length && !has(args, /[dDmMcCfu]/, "--delete", "--move", "--copy", "--force", "--set-upstream-to", "--unset-upstream", "--edit-description") || has(args, /l/, "--list");
  if (sub === "remote") return !first || first === "show" || first === "get-url";
  if (sub === "worktree") return first === "list";
  if (sub === "stash") return first === "list" || first === "show";
  if (sub === "reflog") return first === undefined || !["expire", "delete", "drop"].includes(first);
  if (sub === "symbolic-ref") return rest.length < 2 && !has(args, /d/, "--delete");
  if (sub === "config") return has(args, /l/, "--list", "--get", "--get-all", "--get-regexp", "--get-urlmatch") || first === "get" || first === "list"
    || rest.length === 1 && !["set", "unset", "edit", "rename-section", "remove-section"].includes(first!) && !has(args, /e/, "--unset", "--unset-all", "--edit", "--remove-section", "--rename-section", "--add", "--replace-all");
  return false;
}

function pushProblem(own: GitTree | undefined, args: readonly string[]): string | undefined {
  const [remote = "", ...specs] = positionals("push", args), repo = args.find(arg => arg.startsWith("--repo="))?.slice(7);
  if (LOCAL_REMOTE.test(repo ?? remote)) return "il push verso una cartella di questo computer aggiorna rami condivisi";
  if (has(args, /d/, "--delete", "--mirror", "--prune")) return "il push non puo' cancellare rami remoti";
  if (specs.some(spec => /^\+?:/.test(spec))) return "il push non puo' cancellare rami remoti";
  const forced = has(args, /f/, "--force", "--force-with-lease", "--force-if-includes");
  if (forced && has(args, /(?!)/, "--all", "--branches", "--tags")) return "il push forzato riscrive rami condivisi";
  const target = (spec: string): string => { const plain = spec.replace(/^\+/, ""), end = (plain.split(":")[1] ?? plain).replace(/^refs\/heads\//, ""); return end === "HEAD" || end === "@" ? own?.branch ?? end : end; };
  if (specs.some(spec => (forced || spec.startsWith("+")) && target(spec) !== own?.branch)) return "il push forzato riscrive un ramo che non e' il tuo";
  return undefined;
}

function sharedProblem(own: GitTree | undefined, sub: string, args: readonly string[]): string | undefined {
  const rest = positionals(sub, args);
  if (HISTORY_TOOLS.has(sub)) return `git ${sub} cambia riferimenti o oggetti comuni a tutte le copie`;
  if (readsOnly(sub, args)) return undefined;
  if (sub === "branch" && has(args, /[dDmMCf]/, "--delete", "--move", "--force")) return "non puoi spostare, rinominare o cancellare rami";
  if (sub === "branch" && has(args, /u/, "--set-upstream-to", "--unset-upstream", "--edit-description")) return "la configurazione dei rami e' comune a tutte le copie";
  if (sub === "tag" && has(args, /[df]/, "--delete", "--force")) return "non puoi cancellare o spostare i tag comuni";
  if (sub === "checkout" || sub === "switch") {
    if (has(args, sub === "checkout" ? /B/ : /C/, "--force-create")) return "ricrea un ramo esistente";
    const creates = has(args, sub === "checkout" ? /b/ : /c/, "--create", "--orphan"), detached = has(args, sub === "checkout" ? /(?!)/ : /d/, "--detach");
    if (!creates && !detached && !args.includes("--") && rest.length === 1 && otherBranch(own, rest[0]!)) return `il ramo ${rest[0]} non e' il tuo`;
  }
  if (sub === "rebase") {
    if (has(args, /(?!)/, "--update-refs")) return "--update-refs riscrive anche gli altri rami";
    const branch = has(args, /(?!)/, "--root") ? rest[0] : rest[1];
    if (branch && otherBranch(own, branch)) return `il ramo ${branch} non e' il tuo`;
  }
  if (sub === "fetch" || sub === "pull") {
    if (rest.slice(1).some(spec => { const target = spec.split(":")[1]; return target !== undefined && target !== "" && !/^refs\/(?:remotes|tags)\//.test(target); }) || has(args, /u/, "--update-head-ok") && sub === "fetch") return "il fetch scriverebbe direttamente su un ramo locale";
  }
  if (sub === "push") return pushProblem(own, args);
  if (sub === "config") { const file = args.findIndex(arg => arg === "-f" || arg === "--file"), path = file < 0 ? undefined : args[file + 1]; return path && !isAbsolute(path) && !/(?:^|[\\/])\.\.?(?:git)?(?:[\\/]|$)/.test(path) && !path.startsWith("~") ? undefined : "la configurazione git e' comune a tutte le copie"; }
  if (sub === "worktree") return "le copie di lavoro le gestisce Talos";
  if (sub === "stash") return "lo stash e' comune a tutte le copie: fai un commit sul tuo ramo";
  if (sub === "remote" || sub === "reflog" || sub === "symbolic-ref") return `git ${sub} cambia dati comuni a tutte le copie`;
  return undefined;
}

export function isolatedGitProblem(command: string, workspace: string, cwd: string, env?: NodeJS.ProcessEnv): string | undefined {
  if (!/git/i.test(command)) return undefined;
  const own = gitTreeOf(workspace);
  let problem: string | undefined, redirected = false;
  walkShell(command, cwd, call => {
    if (problem) return;
    const moved = [...call.assignments, ...(call.program === "export" || call.program === "declare" ? call.args : [])].some(word => TREE_VARIABLE.test(word.text));
    if (!/^git(?:\.exe)?$/i.test(call.program)) { redirected ||= moved; return; }
    const { sub, args, dir, explicitTree, overrides } = gitCall(call, env), texts = args.map(word => word.text);
    if (overrides.some(value => RISKY_OVERRIDE.test(value))) { problem = "le opzioni -c con alias o rebase.updateRefs non sono ammesse"; return; }
    problem = sharedProblem(own, sub, texts);
    if (problem || readsOnly(sub, texts)) return;
    if (redirected || moved || explicitTree) { problem = "GIT_DIR, GIT_WORK_TREE, --git-dir e --work-tree non sono ammessi nei comandi che modificano"; return; }
    if (!own) return;
    if (dir === undefined) { problem = "non riesco a capire in quale cartella agirebbe: scrivi il percorso per esteso"; return; }
    const target = gitTreeOf(dir);
    if (target ? target.common === own.common && target.top !== own.top : inside(own.common, canonical(dir))) problem = `agirebbe su un'altra copia del progetto (${target?.top ?? dir})`;
  }, env);
  return problem && `BLOCCATO: lavori in una copia isolata e ${problem}. Usa add, commit, rebase e reset sul tuo ramo${own?.branch ? " " + own.branch : ""}; i rami condivisi li unisce chi ti ha ingaggiato.`;
}
