import { existsSync } from "node:fs";
import { join } from "node:path";
import { missingReferencedPaths, type DoctorFinding } from "./config-doctor.js";
import { indexOverflow, listMemories, readMemoryIndex, type MemoryEntry } from "./project-memory.js";
import { collapseSpaces } from "./text.js";
import { inItalian, type Translator } from "./translator.js";

export const LONG_INSTRUCTIONS_CHARS = 40_000;
const MIN_RULE_CHARS = 30;
const MAX_SHOWN = 5;

export interface InstructionsAuditInput {
  readonly cwd: string;
  readonly files: readonly { readonly path: string; readonly text: string }[];
  readonly memoryDir?: string;
  readonly tr?: Translator;
}

interface Rule { readonly text: string; readonly key: string; readonly place: string }

function rulesOf(file: { readonly path: string; readonly text: string }): Rule[] {
  let fenced = false;
  return file.text.split(/\r?\n/).flatMap((line, index) => {
    if (/^\s*(?:```|~~~)/.test(line)) { fenced = !fenced; return []; }
    if (fenced || /^\s*(?:#|\||<|>)/.test(line)) return [];
    const text = collapseSpaces(line.replace(/^\s*(?:[-*+]|\d+[.)])\s+/, ""));
    const key = text.toLowerCase().replace(/[*_`]/g, "").replace(/[.;:,!]+$/, "");
    return key.length >= MIN_RULE_CHARS ? [{ text, key, place: `${file.path}:${index + 1}` }] : [];
  });
}

function duplicateRules(files: InstructionsAuditInput["files"]): readonly (readonly Rule[])[] {
  const groups = new Map<string, Rule[]>();
  for (const rule of files.flatMap(rulesOf)) groups.set(rule.key, [...groups.get(rule.key) ?? [], rule]);
  return [...groups.values()].filter((group) => group.length > 1);
}

function short(text: string): string {
  return text.length > 80 ? text.slice(0, 77) + "..." : text;
}

function listed(items: readonly string[]): string {
  return items.slice(0, MAX_SHOWN).join(", ") + (items.length > MAX_SHOWN ? ` (+${items.length - MAX_SHOWN})` : "");
}

function memoryProblems(dir: string, cwd: string, tr: Translator): string[] {
  const memories = listMemories(dir), index = readMemoryIndex(dir), fileNames = new Set(memories.map((memory) => memory.file));
  const linked = [...index.matchAll(/\]\(([^)\s]+\.md)\)/g)].map((match) => match[1]!);
  const label = (memory: MemoryEntry): string => memory.file;
  const superseded = memories.filter((memory) => memory.supersededBy);
  const replacedByNote = memories.filter((memory) => !memory.supersededBy && memories.some((other) => other !== memory && other.supersedes?.includes(memory.name)));
  const byBody = new Map<string, string[]>();
  for (const memory of memories) {
    const key = collapseSpaces(memory.body).toLowerCase();
    if (key.length >= MIN_RULE_CHARS) byBody.set(key, [...byBody.get(key) ?? [], label(memory)]);
  }
  const twins = [...byBody.values()].filter((group) => group.length > 1).map((group) => group.join(" = "));
  const lost = [...new Set(linked)].filter((name) => !/^[a-z]+:/i.test(name) && !fileNames.has(name) && !existsSync(join(dir, name)));
  const unlisted = index.trim() ? memories.filter((memory) => !memory.supersededBy && !linked.includes(memory.file)).map(label) : [];
  const incomplete = memories.filter((memory) => !memory.description || !memory.type).map(label);
  const missing = memories.filter((memory) => !memory.supersededBy).flatMap((memory) => {
    const paths = missingReferencedPaths(memory.body, cwd);
    return paths.length ? [tr("{file} cita percorsi che non esistono: {paths}", "{file} mentions paths that do not exist: {paths}", { file: label(memory), paths: listed(paths) })] : [];
  });
  const overflow = indexOverflow(index);
  return [
    ...(overflow ? [tr("MEMORY.md è troppo lungo: {hidden} righe su {total} non vengono lette", "MEMORY.md is too long: {hidden} of {total} lines are not read", overflow)] : []),
    ...(superseded.length ? [tr("superate da altre, si possono eliminare: {names}", "replaced by others, can be deleted: {names}", { names: listed(superseded.map((memory) => `${label(memory)} → ${memory.supersededBy}`)) })] : []),
    ...(replacedByNote.length ? [tr("un'altra memoria dice di sostituirle: {names}", "another memory says it replaces them: {names}", { names: listed(replacedByNote.map(label)) })] : []),
    ...(twins.length ? [tr("con lo stesso testo: {names}", "with the same text: {names}", { names: listed(twins) })] : []),
    ...(lost.length ? [tr("MEMORY.md rimanda a file che non esistono: {names}", "MEMORY.md points to files that do not exist: {names}", { names: listed(lost) })] : []),
    ...(unlisted.length ? [tr("non elencate in MEMORY.md: {names}", "not listed in MEMORY.md: {names}", { names: listed(unlisted) })] : []),
    ...(incomplete.length ? [tr("senza descrizione o tipo valido: {names}", "without a description or a valid type: {names}", { names: listed(incomplete) })] : []),
    ...missing.slice(0, MAX_SHOWN),
  ];
}

export function auditInstructions(input: InstructionsAuditInput): readonly DoctorFinding[] {
  const tr = input.tr ?? inItalian;
  const files = input.files.filter((file, index) => input.files.findIndex((other) => other.path === file.path) === index);
  const duplicates = duplicateRules(files);
  const instructions = [
    ...files.filter((file) => file.text.length > LONG_INSTRUCTIONS_CHARS).map((file) => tr("{file} è molto lungo ({count} caratteri): il modello rischia di trascurarne una parte", "{file} is very long ({count} characters): the model may overlook part of it", { file: file.path, count: file.text.length })),
    ...duplicates.slice(0, MAX_SHOWN).map((group) => tr("regola ripetuta \"{rule}\": {places}", "repeated rule \"{rule}\": {places}", { rule: short(group[0]!.text), places: listed(group.map((rule) => rule.place)) })),
    ...(duplicates.length > MAX_SHOWN ? [tr("altre {count} regole ripetute", "{count} more repeated rules", { count: duplicates.length - MAX_SHOWN })] : []),
  ];
  const memories = input.memoryDir && existsSync(input.memoryDir) ? memoryProblems(input.memoryDir, input.cwd, tr) : [];
  return [
    ...instructions.map((message) => ({ area: tr("istruzioni", "instructions"), level: "warn" as const, message })),
    ...memories.map((message) => ({ area: tr("memorie", "memories"), level: "warn" as const, message })),
  ];
}
