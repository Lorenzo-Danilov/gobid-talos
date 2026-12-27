import { isReadOnlyCommand } from "../tools/read-only-command.js";
import type { ToolCallPart, ToolResultPart } from "./types.js";

const REPEATS = 3, MAX_REMINDERS = 3, MAX_TRACKED = 400, LONG_SCRIPT = 200, SEQUENCE = 3;
const SHELLS: ReadonlySet<string> = new Set(["bash", "powershell"]);
const WRAPPERS: ReadonlySet<string> = new Set(["execute", "tool_invoke"]), PROGRAM = "run_program";
const PIECES = /"(?:[^"\\]|\\.)*"|'[^']*'|&&|\|\||[^]/g, SEPARATORS: ReadonlySet<string> = new Set(["&&", "||", ";", "\n"]);
const REFUSED = /rifiutat|non autorizzat|non consentit|denied|not allowed|interrott|aborted/i;
const INLINE = /\b(python3?|node|bun|deno|ruby|perl|php)\b[^\n|;&]*?(?:<<|\s-[ce]\s|\s-\s)/;
const MODULES = /(?:^|[\n;'"])\s*(?:from\s+([\w.]+)\s+import|import\s+([\w.]+))|\brequire\(["']([^"']+)/g;

export function proactiveToolsEnabled(env: NodeJS.ProcessEnv): boolean {
  return !/^(0|off|false|no)$/i.test((env["TALOS_PROACTIVE_TOOLS"] ?? "").trim());
}

const plain = (text: string): string => text
  .replace(/"(?:[^"\\]|\\.)*"|'[^']*'/g, "S").replace(/\bhttps?:\/\/\S+/g, "U")
  .replace(/(?:[\w.@~-]*[\\/])+[\w.@*-]*/g, "P").replace(/\b[\w-]+\.[a-z]{1,5}\b/gi, "P").replace(/\b(?=\w*\d)[\da-f]{6,}\b|(?<![a-z])\d+/gi, "N")
  .replace(/\s+/g, " ").trim();

export function commandShape(command: string): { readonly shape: string; readonly heavy: boolean } | undefined {
  const text = command.trim().replace(/^cd\s+\S+\s*(?:&&|;)\s*/, "");
  if (!text || isReadOnlyCommand(text)) return undefined;
  const inline = INLINE.exec(text);
  if (inline && text.length - inline.index >= LONG_SCRIPT) {
    const modules = [...new Set([...text.slice(inline.index).matchAll(MODULES)].map(found => found[1] ?? found[2] ?? found[3]!))].sort();
    if (modules.length) return { shape: `script ${inline[1]} con ${modules.join(", ")}`, heavy: true };
  }
  const steps = (text.replace(/<<-?\s*(['"]?)(\w+)\1[\s\S]*?\n\2\b/g, "<<S").match(PIECES) ?? [])
    .map(piece => SEPARATORS.has(piece) ? "\0" : piece).join("").split("\0")
    .map(step => step.trim()).filter(step => step && !isReadOnlyCommand(step) && !/^(?:git|echo|printf|cd|set|mkdir)\b(?!.*[>|])/.test(step));
  return steps.length ? { shape: steps.map(plain).join(" && "), heavy: steps.join("|").split("|").length > 1 } : undefined;
}

export function errorShape(name: string, output: string): string | undefined {
  if (REFUSED.test(output)) return undefined;
  const lines = output.split("\n").map(line => line.trim()).filter(Boolean);
  const line = lines.find(item => /error|errore|cannot|not found|failed|exception|fatal/i.test(item)) ?? lines[0];
  return line ? `${name}: ${plain(line).slice(0, 160)}` : undefined;
}

const HOW = "Decidi tu se conviene: se il passaggio tornera' ancora, creati ora l'aiuto, senza aspettare che te lo chiedano. "
  + "Prima cerca con skill_search se esiste gia' e in quel caso miglioralo. Altrimenti usa skill_create con scope=project e lo script fra i file, "
  + "e accorpa tutto nella stessa skill: uno strumento da chiamare con extensions, una procedura a piu' comandi con workflows. Dillo all'utente in una frase, provalo su un caso reale e poi usalo. "
  + "Se non conviene, prosegui senza commentare.";

export class ImprovementSignals {
  private readonly counts = new Map<string, number>();
  private readonly told = new Set<string>();
  private step = new Set<string>();
  private failed = false;
  private recent: readonly string[] = [];
  private pending: string | undefined;

  observe(call: ToolCallPart, result: ToolResultPart): void {
    if (WRAPPERS.has(call.name)) return;
    if (result.isError) {
      const inner = call.name === PROGRAM && this.failed, shape = inner ? undefined : errorShape(call.name, result.output);
      this.failed = true;
      if (shape) this.count(`error|${shape}`, `Lo stesso errore e' tornato ${REPEATS} volte: ${shape}. Trova la causa, non il singolo caso, e salva la soluzione con memory_save se servira' ancora.`);
      return;
    }
    const found = SHELLS.has(call.name) ? commandShape(String(call.input["command"] ?? "")) : undefined;
    if (!found) return;
    if (found.heavy) return this.count(`command|${found.shape}`, `Hai scritto a mano ${REPEATS} volte lo stesso tipo di comando: ${found.shape.slice(0, 160)}.`);
    this.recent = [...this.recent, found.shape].slice(-SEQUENCE);
    if (new Set(this.recent).size < SEQUENCE) return;
    const sequence = this.recent.join(" -> "), steps = [...this.recent].sort().join(" & ");
    this.recent = [];
    this.count(`sequence|${steps}`, `Hai ripetuto ${REPEATS} volte la stessa sequenza di comandi: ${sequence.slice(0, 240)}.`);
  }

  take(): string | undefined {
    const text = this.pending;
    this.pending = undefined;
    this.step = new Set();
    this.failed = false;
    return text;
  }

  private count(key: string, what: string): void {
    if (this.step.has(key)) return;
    this.step.add(key);
    if (!this.counts.has(key) && this.counts.size >= MAX_TRACKED) this.counts.delete(this.counts.keys().next().value!);
    const count = (this.counts.get(key) ?? 0) + 1;
    this.counts.set(key, count);
    if (count < REPEATS || this.pending || this.told.has(key) || this.told.size >= MAX_REMINDERS) return;
    this.told.add(key);
    this.pending = `[TALOS_IMPROVE]\n${what} ${HOW}`;
  }
}

const bySession = new WeakMap<object, ImprovementSignals>();
export function improvementSignalsFor(session: object): ImprovementSignals {
  const known = bySession.get(session) ?? new ImprovementSignals();
  bySession.set(session, known);
  return known;
}
