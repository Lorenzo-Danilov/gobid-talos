import { createHash } from "node:crypto";
import { existsSync, lstatSync, readFileSync, readdirSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { homeDirFromEnv } from "./env-paths.js";
import { parseMemoryFile, saveMemory, type SaveMemoryInput } from "./project-memory.js";

export interface MemoryImportSource { readonly label: string; readonly path: string; readonly provider: "claude" | "codex" | "file" }
export interface MemoryImportPage { readonly files: readonly string[]; readonly next?: number }
export function memoryImportSources(env: NodeJS.ProcessEnv, cwd: string): readonly MemoryImportSource[] {
  const home = homeDirFromEnv(env), claude = env["CLAUDE_CONFIG_DIR"] || join(home, ".claude");
  const sources: MemoryImportSource[] = [];
  const add = (label: string, path: string, provider: MemoryImportSource["provider"]) => {
    if (existsSync(path) && !sources.some(source => source.path === path)) sources.push({ label, path, provider });
  };
  add("Claude Code · progetto", join(claude, "projects", cwd.replace(/[^a-zA-Z0-9]/g, "-"), "memory"), "claude");
  add("Codex · memorie", join(env["CODEX_HOME"] || join(home, ".codex"), "memories"), "codex");
  add("Claude Code · CLAUDE.md", join(cwd, "CLAUDE.md"), "claude");
  add("Codex · AGENTS.md", join(cwd, "AGENTS.md"), "codex");
  add("Claude Code · istruzioni utente", join(claude, "CLAUDE.md"), "claude");
  add("Codex · istruzioni utente", join(env["CODEX_HOME"] || join(home, ".codex"), "AGENTS.md"), "codex");
  try {
    for (const entry of readdirSync(join(claude, "projects"), { withFileTypes: true }).slice(0, 200)) {
      if (entry.isDirectory()) add(`Claude Code · ${entry.name}`, join(claude, "projects", entry.name, "memory"), "claude");
    }
  } catch { }
  return sources;
}

export function memoryImportPage(source: MemoryImportSource, offset = 0): MemoryImportPage {
  const stat = lstatSync(source.path);
  if (stat.isSymbolicLink()) throw new Error("Seleziona il percorso reale della memoria");
  if (stat.isFile()) {
    if (!/\.md$/i.test(source.path)) throw new Error("Sono supportate memorie Markdown (.md)");
    return { files: [source.path] };
  }
  if (!stat.isDirectory()) throw new Error("Percorso della memoria non valido");
  let files = readdirSync(source.path, { withFileTypes: true }).filter(entry => entry.isFile() && /\.md$/i.test(entry.name)).map(entry => entry.name).sort();
  if (source.provider === "claude" && files.length > 1) files = files.filter(file => file !== "MEMORY.md");
  return { files: files.slice(offset, offset + 50).map(file => join(source.path, file)), next: offset + 50 < files.length ? offset + 50 : undefined };
}

export function prepareMemoryImport(file: string, provider: MemoryImportSource["provider"]): readonly SaveMemoryInput[] {
  const stat = lstatSync(file);
  if (!stat.isFile() || stat.isSymbolicLink()) throw new Error("La memoria deve essere un file normale");
  if (stat.size > 512 * 1024) throw new Error("Memoria troppo grande: massimo 512 KiB per file");
  const parsed = parseMemoryFile(readFileSync(file, "utf8"));
  if (!parsed.body.trim()) return [];
  const chunks: string[] = [];
  let remaining = parsed.body;
  while (remaining.length) {
    let end = Math.min(16_000, remaining.length);
    if (end < remaining.length) {
      const newline = remaining.lastIndexOf("\n", end);
      if (newline > 8000) end = newline + 1;
      else if (/^[\uDC00-\uDFFF]$/.test(remaining[end]!)) end--;
    }
    const part = remaining.slice(0, end).trim();
    if (part) chunks.push(part);
    remaining = remaining.slice(end);
  }
  const title = (parsed.name || basename(file, ".md")).replace(/\s+/g, " ").trim();
  const preview = parsed.body.split("\n").map(line => line.replace(/^#+\s*/, "").trim()).find(Boolean) || title;
  const stem = title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 30).replace(/-$/, "") || "memory";
  return chunks.map((body, index) => {
    const digest = createHash("sha256").update(`${provider}\0${resolve(file)}\0${body}`).digest("hex").slice(0, 12);
    return { name: `${provider}-${stem}-${digest}`, title: title + (chunks.length > 1 ? ` · ${index + 1}/${chunks.length}` : ""),
      description: (parsed.description || `${provider}: ${preview}`).replace(/\s+/g, " ").slice(0, 300),
      type: parsed.type || "reference", body, source: `${provider}: ${resolve(file)}`.slice(0, 300), createOnly: true };
  });
}

export function importPreparedMemories(dir: string, entries: readonly SaveMemoryInput[]): { imported: number; skipped: number; errors: number } {
  let imported = 0, skipped = 0, errors = 0;
  for (const entry of entries) {
    if (existsSync(join(dir, `${entry.name}.md`))) { skipped++; continue; }
    try { saveMemory(dir, { ...entry, createOnly: true }); imported++; }
    catch { if (existsSync(join(dir, `${entry.name}.md`))) skipped++; else errors++; }
  }
  return { imported, skipped, errors };
}
