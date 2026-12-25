import { redactSecrets } from "../core/secrets.js";
import { getLanguage, tr } from "./i18n.js";
import { oneLine, plainText } from "./terminal-text.js";

const MAX_SOURCE = 8000;
const MAX_DEPTH = 2;

interface Step { readonly words: readonly string[]; readonly piped: boolean }

function withoutHeredocs(source: string): string {
  return source.replace(/<<-?\s*(['"]?)(\w+)\1([^\n]*)\n[\s\S]*?(?:\n\s*\2(?=\s|$)|$)/g, " $3\n");
}

function parseSteps(source: string): readonly Step[] {
  const steps: Step[] = [];
  let words: string[] = [], word = "", open = false, quote = "", piped = false, depth = 0;
  const endWord = (): void => { if (open) words.push(word); word = ""; open = false; };
  const endStep = (nextPiped: boolean): void => {
    endWord();
    if (words.length) steps.push({ words, piped });
    words = []; piped = nextPiped;
  };
  const text = withoutHeredocs(source.slice(0, MAX_SOURCE));
  for (let index = 0; index < text.length; index++) {
    const char = text[index]!, next = text[index + 1];
    if (quote) {
      if (char === quote) quote = "";
      else if (char === "\\" && quote === '"' && (next === '"' || next === "\\" || next === "$")) { word += next; index++; }
      else word += char;
      continue;
    }
    if (depth) { word += char; if (char === "(") depth++; else if (char === ")") depth--; continue; }
    if (char === "'" || char === '"') { quote = char; open = true; continue; }
    if (char === "\\") { if (next !== "\n" && next !== undefined) { word += next; open = true; } index++; continue; }
    if (char === "$" && next === "(") { word += "$("; open = true; depth = 1; index++; continue; }
    if (char === "#" && !open) { while (index + 1 < text.length && text[index + 1] !== "\n") index++; continue; }
    if (char === ">" || char === "<") {
      if (/^\d*$/.test(word)) { word = ""; open = false; } else endWord();
      while (/[<>&]/.test(text[index + 1] ?? "")) index++;
      while (text[index + 1] === " ") index++;
      while (index + 1 < text.length && !/[\s;|&)]/.test(text[index + 1]!)) index++;
      continue;
    }
    if (char === "&" && next === ">") continue;
    if (char === "|" && next !== "|") { endStep(true); if (next === "&") index++; continue; }
    if (char === ";" || char === "\n" || char === "&" || char === "|" || char === "(" || char === ")") { endStep(false); if (next === char) index++; continue; }
    if (/\s/.test(char)) { endWord(); continue; }
    word += char; open = true;
  }
  endStep(false);
  return steps;
}

const LEADERS = new Set(["do", "then", "else", "elif", "if", "while", "until", "!", "{", "time", "sudo", "nohup", "setsid", "exec", "env", "nice", "xargs", "stdbuf"]);
const SILENT = new Set(["cd", "export", "set", "source", ".", "echo", "printf", "true", "false", "for", "case", "done", "fi", "esac", "}", "unset", "local", "trap", "exit", "return", "read", "test", "[", "[[", "wait", "pushd", "popd", "shift", "break", "continue", "function", "alias", "umask"]);
const LOOKING = new Set(["rg", "grep", "egrep", "fgrep", "ag", "cat", "head", "tail", "less", "wc", "nl", "bat", "stat", "file", "jq", "awk", "ls", "tree", "du", "find", "fd", "ps", "pgrep", "which", "command", "type", "mkdir", "sleep"]);
const VALUE_OPTIONS: Readonly<Record<string, RegExp>> = {
  search: /^(?:-[a-zA-Z]*[ABCmgtTf]|--(?:glob|type|max-count|context|after-context|before-context|file))$/,
  read: /^(?:-[nc]|--(?:lines|bytes))$/,
  docker: /^(?:-[efunpvw]|--(?:env|file|user|name|workdir|tail|since|format|filter|project-name|entrypoint|network|volume|publish))$/,
  git: /^(?:-[CcmnF]|--(?:message|git-dir|work-tree|format))$/,
  ssh: /^-[bcDEeFIiJLlmOopQRSWw]$/,
  curl: /^(?:-[AbcdeFHKmoTuwXx]|--(?:data\S*|header|output|request|user|max-time|write-out|cookie|form|retry|connect-timeout|url-query))$/,
};

function operands(words: readonly string[], options?: RegExp): readonly string[] {
  const found: string[] = [];
  for (let index = 0; index < words.length; index++) {
    const word = words[index]!;
    if (options?.test(word)) { index++; continue; }
    if (word.startsWith("-") && word !== "-") continue;
    found.push(word);
  }
  return found;
}

const baseName = (path: string): string => path.replace(/\\/g, "/").split("/").filter(Boolean).at(-1) ?? "";

function clean(text: string, max: number): string {
  const value = oneLine(redactSecrets(plainText(text))).trim();
  return value.length <= max ? value : value.slice(0, max - 1).trimEnd() + "…";
}

function fileNames(paths: readonly string[]): string {
  const names = [...new Set(paths.filter(path => !/[$`]/.test(path) && path !== "-").map(path => clean(baseName(path.replace(/\/?[^/]*[*?][^/]*(?:\/.*)?$/, "")), 32)).filter(name => name && name !== "." && name !== ".." && name !== "~"))];
  return names.length > 2 ? `${names[0]}, ${names[1]} +${names.length - 2}` : names.join(", ");
}

function searched(pattern: string): string {
  const names = pattern.replace(/\((?:\?:)?[^()\\]*\)\?/g, " ").split(/\\?\|/)
    .map(part => part.replace(/\\[bBswdSWD][+*]?/g, " ").replace(/\.\*/g, " ").replace(/\\(.)/g, "$1").replace(/^[\^(\s]+|[$(){\s]+$/g, "").replace(/\s+/g, " ").trim())
    .filter(part => /[\p{L}\p{N}]/u.test(part) && !part.startsWith("$"));
  const first = clean(names[0] ?? "", 28);
  return first ? `“${first}”` : "";
}

function searchPurpose(args: readonly string[]): string {
  if (args.includes("--files")) return listPurpose(operands(args, VALUE_OPTIONS["search"]));
  const explicit = args.findIndex(arg => arg === "-e" || arg === "--regexp");
  const rest = explicit >= 0 ? [args[explicit + 1] ?? "", ...operands([...args.slice(0, explicit), ...args.slice(explicit + 2)], VALUE_OPTIONS["search"])] : operands(args, VALUE_OPTIONS["search"]);
  const what = searched(rest[0] ?? ""), where = fileNames(rest.slice(1));
  if (!what) return tr("Cerca nei file", "Search the files");
  return where ? tr("Cerca {what} in {where}", "Search {what} in {where}", { what, where }) : tr("Cerca {what}", "Search {what}", { what });
}

function readPurpose(paths: readonly string[]): string {
  const name = fileNames(paths);
  return name ? tr("Legge {name}", "Read {name}", { name }) : tr("Legge un file", "Read a file");
}

function listPurpose(paths: readonly string[]): string {
  const name = fileNames(paths);
  return name ? tr("Elenca i file in {name}", "List files in {name}", { name }) : tr("Elenca i file", "List files");
}

function gitPurpose(args: readonly string[]): string {
  const [action = ""] = operands(args, VALUE_OPTIONS["git"]);
  switch (action) {
    case "status": case "diff": return tr("Controlla le modifiche in git", "Check the git changes");
    case "log": case "show": case "blame": case "reflog": return tr("Legge la cronologia di git", "Read the git history");
    case "add": case "commit": return tr("Registra le modifiche in git", "Commit the changes");
    case "push": return tr("Invia le modifiche al server git", "Push the changes");
    case "pull": case "fetch": return tr("Scarica le novità da git", "Get the latest from git");
    case "clone": return tr("Scarica un repository", "Clone a repository");
    default: return action ? tr("Usa git {action}", "Use git {action}", { action: clean(action, 20) }) : tr("Usa git", "Use git");
  }
}

function dockerPurpose(args: readonly string[]): string {
  const words = operands(args, VALUE_OPTIONS["docker"]);
  const grouped = words[0] === "compose" || words[0] === "container" || words[0] === "service";
  const action = (grouped ? words[1] : words[0]) ?? "", raw = words[grouped ? 2 : 1] ?? "";
  const name = /[$`{]/.test(raw) ? "" : clean(baseName(raw), 32);
  switch (action) {
    case "ps": case "ls": case "stats": case "inspect": case "top": return name ? tr("Controlla il container {name}", "Check the container {name}", { name }) : tr("Controlla i container", "Check the containers");
    case "logs": return name ? tr("Legge i log di {name}", "Read the logs of {name}", { name }) : tr("Legge i log dei container", "Read the container logs");
    case "exec": return name ? tr("Lavora nel container {name}", "Work in the container {name}", { name }) : tr("Lavora in un container", "Work in a container");
    case "up": case "start": case "run": case "restart": return name ? tr("Avvia il container {name}", "Start the container {name}", { name }) : tr("Avvia i container", "Start the containers");
    case "down": case "stop": case "kill": case "rm": return name ? tr("Ferma il container {name}", "Stop the container {name}", { name }) : tr("Ferma i container", "Stop the containers");
    case "build": case "pull": case "images": case "image": return tr("Prepara le immagini Docker", "Prepare the Docker images");
    default: return tr("Usa Docker", "Use Docker");
  }
}

function packagePurpose(tool: string, args: readonly string[]): string {
  if (tool === "bun" && /^(?:-e|-p|--eval|--print|-)$/.test(args[0] ?? "")) return scriptPurpose("JavaScript", args);
  const [action = "", target = "", ...others] = operands(args);
  if (action === "test" || action === "t") {
    const name = fileNames([target, ...others].filter(path => /[./]/.test(path)));
    return name ? tr("Esegue i test di {name}", "Run the tests in {name}", { name }) : tr("Esegue i test", "Run the tests");
  }
  if (/^(?:install|i|ci|add)$/.test(action)) return tr("Installa le dipendenze", "Install the dependencies");
  const script = action === "run" ? target : action;
  if (/typecheck|^tsc$/.test(script)) return tr("Controlla i tipi", "Check the types");
  if (/^test/.test(script)) return tr("Esegue i test", "Run the tests");
  if (/^build/.test(script)) return tr("Compila il progetto", "Build the project");
  if (/^lint/.test(script)) return tr("Controlla lo stile del codice", "Check the code style");
  return namedPurpose(script ? baseName(script) : tool);
}

function namedPurpose(name: string): string {
  return /^[\w@][\w.@+-]*$/.test(name) ? tr("Esegue {name}", "Run {name}", { name: clean(name, 32) }) : tr("Esegue un comando", "Run a command");
}

function scriptPurpose(language: string, args: readonly string[]): string {
  const module = args.indexOf("-m");
  if (module >= 0 && args[module + 1]) return /pytest|unittest/.test(args[module + 1]!) ? tr("Esegue i test", "Run the tests") : namedPurpose(args[module + 1]!);
  const inline = args.some(arg => /^(?:-c|-e|-p|--eval|--print|-)$/.test(arg));
  const [file = ""] = inline ? [] : operands(args);
  return file && !/[$`]/.test(file) ? namedPurpose(baseName(file)) : tr("Esegue uno script {language}", "Run a {language} script", { language });
}

function addressPurpose(args: readonly string[]): string {
  const address = args.find(arg => /^https?:\/\//.test(arg)) ?? operands(args, VALUE_OPTIONS["curl"])[0] ?? "";
  const host = /^(?:https?:\/\/)?(?:[^@/]*@)?([\w.-]+(?::\d+)?)/.exec(address)?.[1] ?? "";
  return host ? tr("Contatta {host}", "Contact {host}", { host: clean(host, 40) }) : tr("Contatta un indirizzo web", "Contact a web address");
}

function editPurpose(paths: readonly string[]): string {
  const name = fileNames(paths);
  return name ? tr("Modifica {name}", "Change {name}", { name }) : tr("Modifica un file", "Change a file");
}

const changesInPlace = (args: readonly string[]): boolean => args.some(arg => /^(?:-[nErsz]*i|--in-place)/.test(arg));

function sedPurpose(args: readonly string[]): string {
  const explicit = args.some(arg => /^(?:-e|-f|--expression)/.test(arg));
  const paths = operands(args, /^(?:-e|-f|--expression|--file)$/).slice(explicit ? 0 : 1);
  return changesInPlace(args) ? editPurpose(paths) : readPurpose(paths);
}

function unwrapped(source: readonly string[]): readonly string[] {
  let words = source;
  for (;;) {
    const head = words[0] ?? "";
    if (/^\w+\+?=/.test(head) || LEADERS.has(head)) { words = words.slice(1); continue; }
    if (head === "timeout") {
      const duration = words.findIndex((word, index) => index > 0 && /^\d/.test(word));
      if (duration < 0) return [];
      words = words.slice(duration + 1);
      continue;
    }
    if (words !== source && head.startsWith("-")) { words = words.slice(1); continue; }
    return words;
  }
}

function stepPurposes(step: Step, depth: number): readonly string[] {
  const words = unwrapped(step.words), tool = baseName(words[0] ?? "").replace(/\.exe$/i, ""), args = words.slice(1);
  if (!tool || SILENT.has(tool) || /\(\)$/.test(tool)) return [];
  switch (tool) {
    case "rg": case "grep": case "egrep": case "fgrep": case "ag": return [searchPurpose(args)];
    case "sed": return [sedPurpose(args)];
    case "cat": case "head": case "tail": case "less": case "wc": case "nl": case "bat": case "stat": case "file": return [readPurpose(operands(args, VALUE_OPTIONS["read"]))];
    case "jq": case "awk": return [readPurpose(operands(args, /^(?:-F|-v|--arg)$/).slice(1))];
    case "diff": case "cmp": return [tr("Confronta i file", "Compare files")];
    case "ls": case "tree": case "du": return [listPurpose(operands(args))];
    case "find": case "fd": return [listPurpose(args.slice(0, Math.max(0, args.findIndex(arg => arg.startsWith("-")))))];
    case "git": return [gitPurpose(args)];
    case "docker": case "podman": return [dockerPurpose(args)];
    case "npm": case "pnpm": case "yarn": case "bun": case "npx": case "bunx": return [packagePurpose(tool, args)];
    case "cargo": case "go": case "make": return [packagePurpose(tool, args)];
    case "tsc": return [tr("Controlla i tipi", "Check the types")];
    case "pytest": case "vitest": case "jest": return [tr("Esegue i test", "Run the tests")];
    case "python": case "python3": return [scriptPurpose("Python", args)];
    case "node": case "deno": return [scriptPurpose("JavaScript", args)];
    case "powershell": case "pwsh": return [tr("Esegue uno script {language}", "Run a {language} script", { language: "PowerShell" })];
    case "curl": case "wget": return [addressPurpose(args)];
    case "ps": case "pgrep": case "top": case "ss": case "lsof": case "netstat": return [tr("Controlla i processi attivi", "Check the running processes")];
    case "kill": case "pkill": case "killall": return [tr("Ferma un processo", "Stop a process")];
    case "which": case "command": case "type": return [tr("Controlla se è installato {name}", "Check whether {name} is installed", { name: clean(operands(args)[0] ?? "", 32) })];
    case "mkdir": return [tr("Crea una cartella", "Create a folder")];
    case "touch": case "tee": case "chmod": case "chown": return [editPurpose(operands(args).slice(tool.startsWith("ch") ? 1 : 0))];
    case "cp": case "rsync": case "scp": return [tr("Copia dei file", "Copy files")];
    case "mv": return [tr("Sposta dei file", "Move files")];
    case "rm": case "rmdir": { const paths = operands(args), name = paths.some(path => /[*?$`]/.test(path)) ? "" : fileNames(paths); return [name ? tr("Elimina {name}", "Delete {name}", { name }) : tr("Elimina dei file", "Delete files")]; }
    case "sleep": return [tr("Attende un momento", "Wait a moment")];
    case "sh": case "bash": case "zsh": {
      const inline = args.findIndex(arg => /^-[a-z]*c$/.test(arg));
      const inner = inline >= 0 && depth < MAX_DEPTH ? purposesOf(args[inline + 1] ?? "", depth + 1) : [];
      return inner.length ? inner : [scriptPurpose("shell", args)];
    }
    case "ssh": {
      const [target = "", ...remote] = operands(args, VALUE_OPTIONS["ssh"]);
      const server = clean(target.split("@").at(-1) ?? "", 32), inner = depth < MAX_DEPTH ? purposesOf(remote.join(" "), depth + 1)[0] : undefined;
      if (!server) return [tr("Si collega a un server", "Connect to a server")];
      return [inner ? tr("Su {server}: {action}", "On {server}: {action}", { server, action: inner.charAt(0).toLowerCase() + inner.slice(1) }) : tr("Si collega a {server}", "Connect to {server}", { server })];
    }
    default: return [namedPurpose(tool)];
  }
}

function resolved(steps: readonly Step[]): readonly Step[] {
  const values = new Map<string, string>();
  return steps.map(step => {
    const words = step.words.map(word => word.replace(/\$\{?(\w+)\}?/g, (whole, name: string) => values.get(name) ?? whole));
    for (const word of words) {
      const assigned = /^(\w+)=([^$`]*)$/.exec(word);
      if (!assigned) break;
      values.set(assigned[1]!, assigned[2]!);
    }
    return { ...step, words };
  });
}

function purposesOf(command: string, depth: number): readonly string[] {
  const steps = resolved(parseSteps(command)).filter(step => !step.piped);
  const wait = tr("Attende un momento", "Wait a moment");
  const looks = (step: Step): boolean => {
    const [tool = "", ...args] = unwrapped(step.words);
    return LOOKING.has(baseName(tool)) || tool === "sed" && !changesInPlace(args);
  };
  const ordered = [...steps.filter(step => !looks(step)), ...steps.filter(looks)];
  const all = [...new Set(ordered.flatMap(step => stepPurposes(step, depth)))];
  const useful = all.filter(purpose => purpose !== wait);
  return useful.length ? useful : all;
}

const REMEMBERED_COMMANDS = 2000;
const remembered = new Map<string, readonly string[]>();
let rememberedLanguage = getLanguage();

export function commandPurposes(command: string): readonly string[] {
  if (rememberedLanguage !== getLanguage() || remembered.size >= REMEMBERED_COMMANDS) { remembered.clear(); rememberedLanguage = getLanguage(); }
  const known = remembered.get(command);
  if (known) return known;
  const purposes = purposesOf(command, 0);
  remembered.set(command, purposes);
  return purposes;
}
