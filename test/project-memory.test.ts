import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  MemoryError, containsSecret, deleteMemory, listMemories, parseMemoryFile, readMemory, readMemoryIndex,
  removeIndexLine, saveMemory, truncatedIndex, upsertIndexLine,
} from "../src/core/project-memory.js";
import { memorySystemBlock } from "../src/core/memory-prompt.js";
import { defaultMemoryDir, defaultSessionDir, projectStateDir } from "../src/core/env-paths.js";
import { buildConfig } from "../src/core/config.js";
import { memoryDeleteTool, memoryReadTool, memorySaveTool } from "../src/tools/memory-tools.js";
import type { Provider, ToolContext } from "../src/core/types.js";

function tempDir(): string {
  return mkdtempSync(join(tmpdir(), "talos-memoria-"));
}

const feedback = {
  name: "test-reali",
  description: "I test di integrazione usano un database vero, mai mock",
  type: "feedback",
  body: "Usa un Postgres reale nei test di integrazione.\n\n**Why:** i mock hanno nascosto una migrazione rotta il 2026-10-20.\n\n**How to apply:** ogni test che tocca il DB.",
};

test("saveMemory: scrive file con frontmatter e riga in MEMORY.md", () => {
  const dir = join(tempDir(), "memory");
  try {
    const result = saveMemory(dir, { ...feedback, title: "Test con DB reale" });
    assert.equal(result.created, true);
    assert.deepEqual(result.warnings, []);
    const raw = readFileSync(join(dir, "test-reali.md"), "utf8");
    assert.match(raw, /^---\nname: test-reali\ndescription: .+\nmetadata:\n {2}type: feedback\n {2}created: \d{4}-\d{2}-\d{2}\n {2}updated: \d{4}-\d{2}-\d{2}\n---\n/);
    const parsed = parseMemoryFile(raw);
    assert.equal(parsed.type, "feedback");
    assert.equal(parsed.description, feedback.description);
    assert.equal(readMemoryIndex(dir), `- [Test con DB reale](test-reali.md) — ${feedback.description}\n`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("saveMemory: lo stesso nome aggiorna file e riga senza duplicarla", () => {
  const dir = tempDir();
  try {
    saveMemory(dir, feedback);
    saveMemory(dir, { name: "altro", description: "Riferimento", type: "reference", body: "Dashboard su grafana.example.com" });
    const again = saveMemory(dir, { ...feedback, hook: "solo DB veri" });
    assert.equal(again.created, false);
    const lines = readMemoryIndex(dir).trim().split("\n");
    assert.equal(lines.length, 2);
    assert.equal(lines[0], "- [Test reali](test-reali.md) — solo DB veri");
    assert.equal(listMemories(dir).length, 2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("saveMemory: valida nome, tipo, corpo e rifiuta i segreti", () => {
  const dir = tempDir();
  try {
    assert.throws(() => saveMemory(dir, { ...feedback, name: "Nome Con Spazi" }), MemoryError);
    assert.throws(() => saveMemory(dir, { ...feedback, type: "nota" }), /type non valido/);
    assert.throws(() => saveMemory(dir, { ...feedback, body: "  " }), /corpo vuoto/);
    assert.throws(() => saveMemory(dir, { ...feedback, description: "" }), /description/);
    assert.throws(() => saveMemory(dir, { ...feedback, body: "token ghp_abcdefghijklmnopqrstuvwxyz0123456789" }), /segreto/);
    assert.equal(existsSync(join(dir, "MEMORY.md")), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("saveMemory: avvisa per Why/How mancanti, date relative e link rotti", () => {
  const dir = tempDir();
  try {
    const result = saveMemory(dir, { name: "rilascio", description: "Freeze", type: "project", body: "Freeze da domani, vedi [[inesistente]]" });
    assert.equal(result.warnings.length, 3);
    assert.ok(result.warnings.some((w) => w.includes("**Why:**")));
    assert.ok(result.warnings.some((w) => w.includes("date relative")));
    assert.ok(result.warnings.some((w) => w.includes("[[inesistente]]")));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("deleteMemory: toglie file e riga, lascia le altre", () => {
  const dir = tempDir();
  try {
    saveMemory(dir, feedback);
    saveMemory(dir, { name: "chi-sono", description: "Ruolo utente", type: "user", body: "Sviluppatore backend" });
    assert.equal(deleteMemory(dir, "test-reali"), true);
    assert.equal(existsSync(join(dir, "test-reali.md")), false);
    assert.doesNotMatch(readMemoryIndex(dir), /test-reali/);
    assert.match(readMemoryIndex(dir), /chi-sono\.md/);
    assert.equal(deleteMemory(dir, "test-reali"), false);
    assert.equal(deleteMemory(dir, "../fuori"), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("indice: upsert collassa i doppioni, remove svuota", () => {
  const index = "- [A](a.md) — uno\n- [B](b.md) — due\n- [A bis](a.md) — doppio\n";
  assert.equal(upsertIndexLine(index, "a", "- [A](a.md) — nuovo"), "- [A](a.md) — nuovo\n- [B](b.md) — due\n");
  assert.equal(upsertIndexLine("", "c", "- [C](c.md) — tre"), "- [C](c.md) — tre\n");
  assert.equal(removeIndexLine("- [A](a.md) — uno\n", "a"), "");
});

test("truncatedIndex: tronca oltre la soglia di righe con un avviso", () => {
  const index = Array.from({ length: 250 }, (_, i) => `- [M${i}](m${i}.md) — gancio`).join("\n");
  const out = truncatedIndex(index, 200);
  assert.ok(out.includes("m199.md"));
  assert.ok(!out.includes("m200.md"));
  assert.match(out, /troncato a 200 righe/);
  assert.equal(truncatedIndex("- [A](a.md) — x\n", 200), "- [A](a.md) — x");
});

test("parseMemoryFile: accetta anche type di primo livello e file senza frontmatter", () => {
  assert.equal(parseMemoryFile("---\nname: x\ndescription: d\ntype: user\n---\ncorpo").type, "user");
  assert.equal(parseMemoryFile("solo testo").body, "solo testo");
  const nested = parseMemoryFile("---\nname: y\nmetadata:\n  type: reference\n  other: 1\ndescription: \"con: due punti\"\n---\n\nb");
  assert.equal(nested.type, "reference");
  assert.equal(nested.description, "con: due punti");
});

test("containsSecret: riconosce chiavi note e ignora testo normale", () => {
  assert.equal(containsSecret("-----BEGIN OPENSSH PRIVATE KEY-----"), true);
  assert.equal(containsSecret("chiave sk-ant-api03-abcdefghijklmnopqrstuvwxyz"), true);
  assert.equal(containsSecret("AKIAABCDEFGHIJKLMNOP"), true);
  assert.equal(containsSecret("il deploy parte da main su Dokploy"), false);
});

test("memorySystemBlock: guida + indice, vuoto se la memoria e' spenta", () => {
  const dir = tempDir();
  try {
    assert.match(memorySystemBlock(dir), /nessuna memoria salvata/);
    saveMemory(dir, feedback);
    const block = memorySystemBlock(dir);
    assert.match(block, /# Memoria persistente/);
    assert.match(block, /memory_save/);
    assert.match(block, /\(test-reali\.md\)/);
    assert.equal(memorySystemBlock(""), "");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("defaultMemoryDir: accanto alle sessioni, spostabile e disattivabile", () => {
  const home = tempDir();
  try {
    const env = { HOME: home, USERPROFILE: home } as NodeJS.ProcessEnv;
    const cwd = join(home, "progetto");
    assert.equal(defaultMemoryDir(cwd, env), join(projectStateDir(cwd, env), "memory"));
    assert.equal(defaultSessionDir(cwd, env), join(projectStateDir(cwd, env), "sessions"));
    assert.equal(defaultMemoryDir(cwd, { ...env, TALOS_AUTO_MEMORY: "0" }), "");
    assert.equal(defaultMemoryDir(cwd, { ...env, TALOS_MEMORY_DIR: "/tmp/mem-x" }), "/tmp/mem-x");
    const config = buildConfig({ cwd: home, env: { ...env, TALOS_NO_GLOBAL_CONFIG: "1" } });
    assert.equal(config.memoryDir, defaultMemoryDir(home, env));
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

function ctxFor(memoryDir: string | undefined): ToolContext {
  return {
    cwd: tmpdir(),
    fsRoots: [],
    signal: new AbortController().signal,
    confirm: async () => { throw new Error("la memoria non deve chiedere conferma"); },
    ...(memoryDir ? { memoryDir } : {}),
  };
}

function text(out: unknown): string {
  return typeof out === "string" ? out : String((out as { output?: string }).output ?? "");
}

test("memory tools: salvano fuori dalle radici confinate, leggono e cancellano", async () => {
  const dir = tempDir();
  try {
    const ctx = ctxFor(dir);
    const saved = text(await memorySaveTool.handler({ ...feedback }, ctx));
    assert.match(saved, /memoria creata/);
    const listing = text(await memoryReadTool.handler({}, ctx));
    assert.match(listing, /test-reali \[feedback\]/);
    const one = text(await memoryReadTool.handler({ name: "test-reali" }, ctx));
    assert.match(one, /\*\*How to apply:\*\*/);
    const bad = await memorySaveTool.handler({ ...feedback, type: "boh" }, ctx);
    assert.equal((bad as { isError?: boolean }).isError, true);
    assert.match(text(await memoryDeleteTool.handler({ name: "test-reali" }, ctx)), /cancellata/);
    assert.equal(readMemory(dir, "test-reali"), undefined);
    writeFileSync(join(dir, "MEMORY.md"), "");
    const off = await memorySaveTool.handler({ ...feedback }, ctxFor(undefined));
    assert.equal((off as { isError?: boolean }).isError, true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("agente: il modello salva con memory_save e il giro dopo riceve la novita' senza cambiare il system", async () => {
  const { bootstrap } = await import("../src/core/bootstrap.js");
  const { runTurn } = await import("../src/core/agent.js");
  const root = tempDir();
  const cwd = join(root, "workspace");
  const home = join(root, "home");
  mkdirSync(cwd);
  const env: NodeJS.ProcessEnv = {
    HOME: home, USERPROFILE: home, TALOS_CONFIG_DIR: join(home, ".talos"),
    TALOS_NO_GLOBAL_CONFIG: "1", TALOS_DEFAULT_TRUST: "deny", TALOS_TOOL_PROFILE: "standard",
    TALOS_NO_SKILLS: "1", TALOS_WORKSPACE_SESSIONS: "0", TALOS_CTX_LEARN: "0",
  };
  const harness = await bootstrap({ cwd, env });
  try {
    const systems: string[] = [], contexts: string[] = [];
    let calls = 0;
    const provider: Provider = {
      id: "mem-test", models: ["model"],
      complete: async (req) => {
        systems.push(req.system);
        contexts.push(req.turnContext ?? "");
        calls++;
        if (calls === 1) {
          return { text: "", stopReason: "tool_use", usage: { inputTokens: 5, outputTokens: 1 },
            toolCalls: [{ type: "tool_call", id: "c1", name: "memory_save", input: { ...feedback } }] };
        }
        return { text: "ok", toolCalls: [], stopReason: "end", usage: { inputTokens: 5, outputTokens: 1 } };
      },
    };
    harness.providers.register(provider);
    harness.setModel("mem-test/model");
    await runTurn(harness.deps(async () => false), "usa sempre un DB vero nei test, ricordatelo", () => {}, new AbortController().signal);
    const dir = harness.config.memoryDir ?? "";
    assert.ok(dir.startsWith(join(home, ".talos", "projects")));
    assert.ok(existsSync(join(dir, "test-reali.md")), "memoria scritta senza conferma e fuori dal workspace");
    assert.match(systems[0] ?? "", /# Memoria persistente/);
    await runTurn(harness.deps(async () => false), "ciao", () => {}, new AbortController().signal);
    assert.equal(systems.at(-1), systems[0]);
    assert.match(contexts.at(-1) ?? "", /\[TALOS_MEMORY_UPDATE\][\s\S]*\(test-reali\.md\)/);
  } finally {
    harness.dispose?.();
    rmSync(root, { recursive: true, force: true });
  }
});

test("truncatedIndex: righe lunghe accorciate, cosi' un indice di 116 voci verbose resta intero", () => {
  const long = "dettaglio ".repeat(40);
  const index = Array.from({ length: 116 }, (_, i) => `- [M${i}](m${i}.md) — ${long}`).join("\n");
  assert.ok(index.length > 25_000, "senza accorciare supererebbe il limite in caratteri");
  const out = truncatedIndex(index);
  assert.ok(out.includes("m115.md"), "l'ultima voce resta visibile");
  assert.doesNotMatch(out, /troncato/);
  assert.ok(out.split("\n").every((line) => line.length <= 220));
});

test("truncatedIndex: il tetto per riga scende finche' tutte le voci entro la soglia restano visibili", () => {
  const line = (i: number) => `- [M${i}](m${i}.md) — ${"x".repeat(190)}`;
  const full = truncatedIndex(Array.from({ length: 200 }, (_, i) => line(i)).join("\n"));
  assert.equal(full.split("\n").filter((row) => row.startsWith("- [")).length, 200);
  assert.ok(full.includes("m199.md"));
  assert.ok(full.length <= 25_000);
  assert.doesNotMatch(full, /troncato/);
  const over = truncatedIndex(Array.from({ length: 250 }, (_, i) => line(i)).join("\n"));
  assert.match(over, /troncato a 200 righe: 50 righe non mostrate/);
});

test("saveMemory: un gancio lungo entra nell'indice accorciato e viene segnalato", () => {
  const dir = join(tempDir(), "memory");
  try {
    const result = saveMemory(dir, { ...feedback, hook: "stato ".repeat(60) });
    assert.ok(result.indexLine.length <= 220);
    assert.match(result.indexLine, /…$/);
    assert.ok(result.warnings.some((w) => /gancio dell'indice accorciato a 150 caratteri/.test(w)));
    assert.equal(saveMemory(dir, { ...feedback, hook: "solo DB veri" }).warnings.some((w) => /gancio/.test(w)), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("memorySystemBlock: dichiara la memoria di Claude Code della stessa cartella come separata", () => {
  const root = tempDir();
  try {
    const cwd = join(root, "progetto"), dir = join(root, "talos-memory");
    const claude = join(root, ".claude", "projects", cwd.replace(/[^a-zA-Z0-9]/g, "-"), "memory");
    mkdirSync(dir, { recursive: true });
    const env = { HOME: root };
    assert.doesNotMatch(memorySystemBlock(dir, { cwd, env }), /Claude Code \(/, "nessuna memoria esterna: nessuna nota");
    mkdirSync(claude, { recursive: true });
    writeFileSync(join(claude, "MEMORY.md"), "- [Nota](nota.md) — CONTENUTO-ESTERNO\n");
    assert.doesNotMatch(memorySystemBlock(dir, { cwd, env }), /Claude Code \(/, "il solo indice non basta");
    writeFileSync(join(claude, "nota.md"), "CONTENUTO-ESTERNO");
    const empty = memorySystemBlock(dir, { cwd, env });
    assert.match(empty, /nessuna memoria salvata/);
    assert.ok(empty.includes(claude), "dice dove sta l'altra memoria");
    assert.match(empty, /separata da questa/);
    assert.doesNotMatch(empty, /CONTENUTO-ESTERNO/, "il contenuto non entra nel prompt");
    saveMemory(dir, feedback);
    assert.ok(memorySystemBlock(dir, { cwd, env }).includes(claude), "anche con memorie proprie");
    assert.ok(!memorySystemBlock(dir, { cwd, env: { ...env, TALOS_NO_GLOBAL_CONFIG: "1" } }).includes(claude));
    assert.ok(!memorySystemBlock(dir).includes(claude), "senza contesto resta com'era");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('large project memories persist beyond 20000 characters and named reads page without inflating the prompt',async()=>{
 const dir=tempDir(),body=('Dettaglio operativo del progetto.\n').repeat(3000).trim();
 try{
  const saved=await memorySaveTool.handler({...feedback,name:'large-project',body},ctxFor(dir));assert.notEqual((saved as {isError?:boolean}).isError,true,text(saved));
  assert.equal(readMemory(dir,'large-project')?.body,body);
  const prompt=memorySystemBlock(dir);assert.ok(prompt.length<10000);assert.ok(!prompt.includes(body));
  let offset=0,reconstructed='';
  do{
   const result=await memoryReadTool.handler({name:'large-project',offset,max_chars:20000},ctxFor(dir)) as {output:string;structuredContent:{offset:number;returned_chars:number;next_offset:number|null;total_chars:number}};
   assert.notEqual((result as {isError?:boolean}).isError,true);assert.equal(result.structuredContent.offset,offset);assert.equal(result.structuredContent.total_chars,body.length);
   const page=result.output.split('\n\n')[1]!;reconstructed+=page;
   if(result.structuredContent.next_offset===null)break;offset=result.structuredContent.next_offset;
  }while(offset<body.length);
  assert.equal(reconstructed,body);
  const invalid=await memoryReadTool.handler({name:'large-project',max_chars:50001},ctxFor(dir));assert.equal((invalid as {isError?:boolean}).isError,true);
 }finally{rmSync(dir,{recursive:true,force:true});}
});

test('large memory limit does not overwrite existing data and pagination preserves Unicode boundaries',async()=>{
 const dir=tempDir();try{
  const {MAX_BODY_CHARS}=await import('../src/core/project-memory.js');
  const body='A'+String.fromCodePoint(0x10437)+'B';saveMemory(dir,{...feedback,name:'unicode-note',body});
  const tooLarge=await memorySaveTool.handler({...feedback,name:'unicode-note',body:'x'.repeat(MAX_BODY_CHARS+1)},ctxFor(dir));
  assert.equal((tooLarge as {isError?:boolean}).isError,true);assert.equal(readMemory(dir,'unicode-note')?.body,body);
  const page=await memoryReadTool.handler({name:'unicode-note',offset:1,max_chars:1},ctxFor(dir)) as {output:string;structuredContent:{next_offset:number;returned_chars:number}};
  assert.equal(page.structuredContent.returned_chars,2);assert.equal(page.structuredContent.next_offset,3);assert.match(page.output,new RegExp(String.fromCodePoint(0x10437)));
  const split=await memoryReadTool.handler({name:'unicode-note',offset:2},ctxFor(dir));assert.equal((split as {isError?:boolean}).isError,true);
 }finally{rmSync(dir,{recursive:true,force:true});}
});
