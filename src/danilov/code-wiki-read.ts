import { LANGUAGES, type LanguageSpec } from "./code-wiki-languages.js";
import { compileLanguage, LanguageSpecError, normalizeExtension, type CompiledLanguage } from "./code-wiki-generic.js";

export interface ReadConfig {
  readonly only?: readonly string[];
  readonly include?: readonly string[];
  readonly exclude?: readonly string[];
  readonly aliases?: Readonly<Record<string, string>>;
  readonly languages?: readonly LanguageSpec[];
  readonly maxFiles?: number;
  readonly maxFileBytes?: number;
}

export type FileLanguage = CompiledLanguage | null;

const BUILTIN: ReadonlyMap<string, CompiledLanguage> = new Map(LANGUAGES.map((spec) => [spec.id, compileLanguage(spec)]));
const MAX_LANGUAGES = 24;
const MAX_LIST = 64;

function globToRegex(pattern: string): RegExp {
  const clean = pattern.trim().replace(/\\/g, "/").replace(/^\.\//, "").replace(/\/+$/, "");
  if (!clean || clean.length > 200) throw new LanguageSpecError(`esclusione non valida: ${pattern}`);
  let body = "";
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i]!;
    if (ch === "*" && clean[i + 1] === "*") { body += ".*"; i++; if (clean[i + 1] === "/") i++; }
    else if (ch === "*") body += "[^/]*";
    else if (ch === "?") body += "[^/]";
    else body += ch.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  }
  return clean.includes("/") ? new RegExp(`^${body}(?:/|$)`) : new RegExp(`(?:^|/)${body}(?:/|$)`);
}

export function dottedExtension(path: string): string {
  const name = path.split("/").pop() ?? path;
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot).toLowerCase() : "";
}

export class ReadPlan {
  private readonly byExt = new Map<string, FileLanguage>();
  private readonly excluded: readonly RegExp[];
  readonly languages: ReadonlyMap<string, CompiledLanguage>;
  readonly maxFiles?: number;
  readonly maxFileBytes?: number;

  constructor(readonly config: ReadConfig = {}) {
    const languages = new Map(BUILTIN);
    for (const spec of config.languages ?? []) {
      const { parser: _parser, ...rules } = spec as LanguageSpec & { parser?: unknown };
      languages.set(spec.id, compileLanguage(rules));
    }
    this.languages = languages;
    const custom = new Set((config.languages ?? []).map((spec) => spec.id));
    for (const [id, lang] of languages) {
      for (const ext of lang.extensions) {
        if (!this.byExt.has(ext) || custom.has(id)) this.byExt.set(ext, lang);
      }
    }
    for (const [ext, id] of Object.entries(config.aliases ?? {})) {
      const key = normalizeExtension(ext);
      if (id === "text") { this.byExt.set(key, null); continue; }
      const lang = languages.get(id);
      if (!lang) throw new LanguageSpecError(`alias ${key}: linguaggio sconosciuto "${id}" (disponibili: ${[...languages.keys()].join(", ")}, text)`);
      this.byExt.set(key, lang);
    }
    for (const ext of config.include ?? []) {
      const key = normalizeExtension(ext);
      if (!this.byExt.has(key)) this.byExt.set(key, null);
    }
    if (config.only?.length) {
      const only = new Set(config.only.map(normalizeExtension));
      for (const key of [...this.byExt.keys()]) if (!only.has(key)) this.byExt.delete(key);
      for (const key of only) if (!this.byExt.has(key)) this.byExt.set(key, null);
    }
    this.excluded = (config.exclude ?? []).map(globToRegex);
    if (config.maxFiles !== undefined) this.maxFiles = config.maxFiles;
    if (config.maxFileBytes !== undefined) this.maxFileBytes = config.maxFileBytes;
  }

  languageOf(path: string): FileLanguage | undefined {
    const ext = dottedExtension(path);
    return ext ? this.byExt.get(ext) : undefined;
  }

  isExcluded(path: string): boolean {
    return this.excluded.some((re) => re.test(path));
  }

  isTest(path: string): boolean {
    const lang = this.languageOf(path);
    return !!lang?.tests?.test(path);
  }

  extensions(): readonly string[] { return [...this.byExt.keys()].sort(); }
}

const plans = new Map<string, ReadPlan>();

export function planFor(config: ReadConfig | undefined): ReadPlan {
  const key = JSON.stringify(config ?? {});
  let plan = plans.get(key);
  if (!plan) {
    plan = new ReadPlan(config ?? {});
    if (plans.size > 16) plans.delete(plans.keys().next().value!);
    plans.set(key, plan);
  }
  return plan;
}


function listField(value: unknown, where: string, map: (item: unknown) => string): string[] | undefined {
  if (value === undefined || value === null) return undefined;
  const items = Array.isArray(value) ? value : typeof value === "string" ? value.split(",") : undefined;
  if (!items) throw new LanguageSpecError(`${where}: serve una lista`);
  if (items.length > MAX_LIST) throw new LanguageSpecError(`${where}: massimo ${MAX_LIST} voci`);
  return [...new Set(items.map(map).filter(Boolean))];
}

function bound(value: unknown, where: string, min: number, max: number): number | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max) throw new LanguageSpecError(`${where}: numero fra ${min} e ${max}`);
  return Math.floor(value);
}

export function patchReadConfig(current: ReadConfig | undefined, raw: unknown): ReadConfig {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new LanguageSpecError("read deve essere un oggetto (only, include, exclude, aliases, languages, maxFiles, maxFileBytes)");
  const patch = raw as Record<string, unknown>;
  const known = ["only", "include", "exclude", "aliases", "languages", "maxFiles", "maxFileBytes"];
  const unknown = Object.keys(patch).filter((key) => !known.includes(key));
  if (unknown.length) throw new LanguageSpecError(`campi sconosciuti in read: ${unknown.join(", ")} (validi: ${known.join(", ")})`);
  const next: Record<string, unknown> = { ...current };
  const set = (key: string, value: unknown) => { if (value === undefined) return; if (Array.isArray(value) && !value.length) delete next[key]; else next[key] = value; };
  if ("only" in patch) set("only", listField(patch["only"], "only", normalizeExtension) ?? []);
  if ("include" in patch) set("include", listField(patch["include"], "include", normalizeExtension) ?? []);
  if ("exclude" in patch) set("exclude", listField(patch["exclude"], "exclude", (item) => String(item ?? "").trim()) ?? []);
  if ("aliases" in patch) {
    const value = patch["aliases"];
    if (value === null || (typeof value === "object" && !Array.isArray(value) && !Object.keys(value as object).length)) delete next["aliases"];
    else if (typeof value !== "object" || Array.isArray(value)) throw new LanguageSpecError("aliases: serve un oggetto { \".ext\": \"linguaggio\" }");
    else next["aliases"] = Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([ext, id]) => [normalizeExtension(ext), String(id)]));
  }
  if ("languages" in patch) {
    const value = patch["languages"];
    const items = Array.isArray(value) ? value : value && typeof value === "object" ? [value] : undefined;
    if (!items) throw new LanguageSpecError("languages: serve una lista di linguaggi (o un linguaggio)");
    const byId = new Map((current?.languages ?? []).map((spec) => [spec.id, spec]));
    for (const item of items) {
      if (!item || typeof item !== "object") throw new LanguageSpecError("languages: ogni voce deve essere un oggetto con id");
      const { remove, ...spec } = item as LanguageSpec & { remove?: unknown };
      if (typeof spec.id !== "string") throw new LanguageSpecError("languages: ogni voce deve avere id");
      if (remove === true) { byId.delete(spec.id); continue; }
      const base = byId.get(spec.id) ?? LANGUAGES.find((lang) => lang.id === spec.id && !lang.parser);
      byId.set(spec.id, base ? { ...base, ...spec } : spec);
    }
    if (byId.size > MAX_LANGUAGES) throw new LanguageSpecError(`languages: massimo ${MAX_LANGUAGES} linguaggi personalizzati`);
    if (byId.size) next["languages"] = [...byId.values()]; else delete next["languages"];
  }
  if ("maxFiles" in patch) { const n = bound(patch["maxFiles"], "maxFiles", 10, 20_000); if (n === undefined) delete next["maxFiles"]; else next["maxFiles"] = n; }
  if ("maxFileBytes" in patch) { const n = bound(patch["maxFileBytes"], "maxFileBytes", 4096, 8 * 1024 * 1024); if (n === undefined) delete next["maxFileBytes"]; else next["maxFileBytes"] = n; }
  const config = next as ReadConfig;
  new ReadPlan(config);
  JSON.stringify(config);
  for (const spec of config.languages ?? []) {
    for (const value of Object.values(spec)) if (value instanceof RegExp) throw new LanguageSpecError(`linguaggio ${spec.id}: scrivi le regex come stringhe`);
  }
  return config;
}

export function rebaseReadConfig(config: ReadConfig | undefined, prefix: string): ReadConfig | undefined {
  if (!config?.exclude?.length || !prefix) return config;
  return { ...config, exclude: config.exclude.map((pattern) => pattern.includes("/") ? `${prefix}/${pattern.replace(/^\.\//, "")}` : pattern) };
}


export function renderReadConfig(config: ReadConfig | undefined): string {
  const plan = planFor(config);
  const lines: string[] = [];
  const custom = new Set((config?.languages ?? []).map((spec) => spec.id));
  const byLang = new Map<string, string[]>();
  for (const ext of plan.extensions()) {
    const lang = plan.languageOf(`x${ext}`);
    const id = lang ? lang.id + (custom.has(lang.id) ? "*" : "") : "senza simboli";
    byLang.set(id, [...byLang.get(id) ?? [], ext]);
  }
  lines.push("estensioni lette:");
  for (const [id, exts] of byLang) lines.push(`  ${id}: ${exts.join(" ")}`);
  if (custom.size) lines.push("  (* = linguaggio personalizzato o corretto per questa mappa)");
  if (config?.only?.length) lines.push(`solo: ${config.only.join(" ")}`);
  if (config?.exclude?.length) lines.push(`escluse: ${config.exclude.join(", ")}`);
  if (config?.maxFiles || config?.maxFileBytes) lines.push(`limiti: ${config.maxFiles ?? 4000} file, ${config.maxFileBytes ?? 1_048_576} byte per file`);
  return lines.join("\n");
}

export const READ_CONFIG_HELP = [
  "configura con read={...}; i campi passati sostituiscono quelli salvati ([] li azzera):",
  '  include: [".vue", ".sql"]   estensioni in piu\' (senza linguaggio: file senza simboli)',
  '  only: [".rs"]               legge solo queste estensioni',
  '  exclude: ["vendor", "gen/**", "*.pb.go"]   cartelle o percorsi da saltare',
  '  aliases: {".mdx": "typescript", ".tpl": "text"}',
  '  languages: [{id: "zig", extensions: [".zig"], blocks: "braces", lineComments: ["//"], exported: "\\\\bpub\\\\b",',
  '    symbols: [{pattern: "^\\\\s*(?:pub\\\\s+)?fn\\\\s+(\\\\w+)", kind: "function"}],',
  '    imports: [{pattern: "@import\\\\(\\"([^\\"]+)\\"\\\\)", resolve: "path"}]}]',
  "  regole simbolo: pattern, kind, name (gruppo), kindGroup, container, scope (any|top|member), opens (container|namespace), symbol:false, exported",
  "  regole import: pattern, group, resolve (path | module | dir | rust-mod); un linguaggio di base con lo stesso id si corregge; {id, remove: true} toglie",
  "reset=true torna alla lettura di base; poi rileggi con action=build.",
].join("\n");
