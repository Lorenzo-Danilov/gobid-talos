import { walkShell, type ShellWord } from "./shell-walk.js";

export const MAX_EXPANDED_CHARS = 16 * 1024 * 1024;
const MAX_LOOP_STEPS = 64;
const RANGE = /\{(-?\d+)\.\.(-?\d+)(?:\.\.(-?\d+))?\}/;
const CHOICE = /\{([^{}]*,[^{}]*)\}/;

export function maxCommandBytes(platform: NodeJS.Platform = process.platform): number {
  return platform === "win32" ? 30_000 : platform === "darwin" ? 900_000 : 120_000;
}

function braceCopies(text: string): { readonly copies: number; readonly saved: number } {
  let rest = text, copies = 1, saved = 0;
  for (let round = 0; round < 200; round++) {
    const range = RANGE.exec(rest);
    if (range) {
      const count = Math.floor(Math.abs(Number(range[2]) - Number(range[1])) / Math.max(1, Math.abs(Number(range[3] ?? 1)))) + 1;
      copies *= count; saved += range[0].length - Math.max(range[1]!.length, range[2]!.length);
      rest = rest.slice(0, range.index) + "_" + rest.slice(range.index + range[0].length); continue;
    }
    const choice = CHOICE.exec(rest);
    if (!choice) break;
    const options = choice[1]!.split(",");
    copies *= options.length; saved += choice[0].length - Math.max(...options.map(option => option.length));
    rest = rest.slice(0, choice.index) + "_" + rest.slice(choice.index + choice[0].length);
  }
  return { copies, saved };
}

export function largestExpansion(command: string, env: NodeJS.ProcessEnv = process.env): number {
  const sizes = new Map<string, number>(), loops: number[] = [];
  let largest = 0;
  const sizeOf = (name: string): number => sizes.get(name) ?? env[name]?.length ?? 0;
  const measure = (word: ShellWord, braces: boolean): number => {
    const { copies, saved } = braces ? braceCopies(word.unquoted) : { copies: 1, saved: 0 };
    return (word.text.length - saved + word.refs.reduce((sum, name) => sum + sizeOf(name), 0)) * copies;
  };
  walkShell(command, undefined, call => {
    if (call.program === "for") loops.push(call.args.slice(2).reduce((sum, word) => sum + braceCopies(word.unquoted).copies, 0));
    if (call.program === "done") loops.pop();
    for (const word of call.assignments) {
      const [, name = "", append = "", value = ""] = /^([A-Za-z_]\w*)(\+?)=([\s\S]*)$/.exec(word.text) ?? [];
      const steps = word.refs.includes(name) || append ? Math.max(1, Math.min(MAX_LOOP_STEPS, loops.reduce((total, count) => total * Math.max(1, count), 1))) : 1;
      for (let step = 0; step < steps; step++) {
        const size = value.length + word.refs.reduce((sum, ref) => sum + sizeOf(ref), 0) + (append ? sizeOf(name) : 0);
        sizes.set(name, size); largest = Math.max(largest, size);
        if (largest > MAX_EXPANDED_CHARS) break;
      }
    }
    largest = Math.max(largest, call.args.reduce((sum, word) => sum + measure(word, true), 0));
  }, env);
  return largest;
}

const EXPANSION_REFUSAL = "comando rifiutato: variabili o parentesi graffe si espandono in oltre " + MAX_EXPANDED_CHARS + " caratteri. Usa un ciclo o un file invece di un testo cosi' lungo.";

export const oversizedExpansion = (command: string, env: NodeJS.ProcessEnv = process.env): string | undefined => largestExpansion(command, env) > MAX_EXPANDED_CHARS ? EXPANSION_REFUSAL : undefined;

export function oversizedCommand(command: string, env: NodeJS.ProcessEnv = process.env, shell: "posix" | "other" = "posix"): string | undefined {
  const bytes = Buffer.byteLength(command), limit = maxCommandBytes();
  if (bytes > limit) return `comando rifiutato: ${bytes} byte, il limite e' ${limit}. Scrivi il contenuto in un file con write_file e passa il percorso al comando.`;
  return shell === "posix" ? oversizedExpansion(command, env) : undefined;
}
