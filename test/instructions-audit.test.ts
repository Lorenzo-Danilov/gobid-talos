import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { auditInstructions } from "../src/core/instructions-audit.js";
import { indexOverflow, saveMemory, truncatedIndex } from "../src/core/project-memory.js";
import { memoryIndexNotice, writeMemoryIndexWarning } from "../src/tui/memory-index-warning.js";
import { getLanguage, setLanguage } from "../src/tui/i18n.js";

function folder(t: { after(fn: () => void): void }): string {
  const dir = mkdtempSync(join(tmpdir(), "talos-instructions-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test("segnala regole ripetute, anche fra file diversi, e file troppo lunghi", (t) => {
  const cwd = folder(t);
  const agents = "# Regole\n- Usa sempre nomi chiari per le variabili locali.\n- Breve\n- Breve\n```\nquesta riga di codice si ripete spesso\nquesta riga di codice si ripete spesso\n```";
  const claude = "1. usa sempre **nomi chiari** per le variabili locali\n";
  const found = auditInstructions({ cwd, files: [{ path: "AGENTS.md", text: agents }, { path: "AGENTS.md", text: agents }, { path: "CLAUDE.md", text: claude }, { path: "LUNGO.md", text: "x".repeat(40_001) }] });
  assert.deepEqual(found.map((item) => [item.area, item.level]), [["istruzioni", "warn"], ["istruzioni", "warn"]]);
  assert.match(found[0]!.message, /LUNGO\.md è molto lungo \(40001 caratteri\)/);
  assert.match(found[1]!.message, /regola ripetuta "Usa sempre nomi chiari.*": AGENTS\.md:2, CLAUDE\.md:1/);
  assert.deepEqual(auditInstructions({ cwd, files: [{ path: "AGENTS.md", text: "- Una regola sola e abbastanza lunga da contare" }] }), []);
});

test("segnala memorie superate, uguali, fuori indice, incomplete o con percorsi spariti, senza toccare i file", (t) => {
  const cwd = folder(t), memoryDir = join(cwd, "memoria");
  mkdirSync(join(cwd, "src"));
  writeFileSync(join(cwd, "src", "vivo.ts"), "");
  const base = { type: "project", title: "T", hook: "h" };
  saveMemory(memoryDir, { ...base, name: "vecchia", description: "Vecchia", body: "Il rilascio parte dal ramo principale ogni lunedi mattina." });
  saveMemory(memoryDir, { ...base, name: "nuova", description: "Nuova", body: "Il rilascio parte dal ramo di sviluppo, vedi `src/vivo.ts` e `src/sparito.ts`.", supersedes: ["vecchia"] });
  saveMemory(memoryDir, { ...base, name: "copia-uno", description: "Uno", body: "Le prove si lanciano una per volta con il comando del progetto." });
  saveMemory(memoryDir, { ...base, name: "copia-due", description: "Due", body: "Le prove si lanciano una per volta  con il comando del progetto." });
  writeFileSync(join(memoryDir, "orfana.md"), "testo senza intestazione");
  writeFileSync(join(memoryDir, "MEMORY.md"), readFileSync(join(memoryDir, "MEMORY.md"), "utf8") + "- [Persa](persa.md) - x\n");
  const snapshot = () => readdirSync(memoryDir).map((name) => name + readFileSync(join(memoryDir, name), "utf8")).join();
  const before = snapshot();
  const messages = auditInstructions({ cwd, files: [], memoryDir }).map((item) => item.message).join("\n");
  assert.match(messages, /superate da altre, si possono eliminare: vecchia\.md → nuova/);
  assert.match(messages, /con lo stesso testo: copia-due\.md = copia-uno\.md/);
  assert.match(messages, /file che non esistono: persa\.md/);
  assert.match(messages, /non elencate in MEMORY\.md: orfana\.md/);
  assert.match(messages, /senza descrizione o tipo valido: orfana\.md/);
  assert.match(messages, /nuova\.md cita percorsi che non esistono: src\/sparito\.ts/);
  assert.equal(snapshot(), before);
  assert.deepEqual(auditInstructions({ cwd, files: [], memoryDir: join(cwd, "assente") }), []);
});

test("avvisa all'avvio solo quando righe dell'indice della memoria restano fuori", (t) => {
  const dir = folder(t), language = getLanguage(), written: string[] = [];
  setLanguage("it");
  t.after(() => setLanguage(language));
  const line = (count: number) => Array.from({ length: count }, (_, i) => "- voce " + i).join("\n") + "\n";
  const start = () => { written.length = 0; writeMemoryIndexWarning({ config: { memoryDir: dir } }, { write: (text) => { written.push(text); } }, { yellow: (text) => text }); return written.join(""); };
  assert.equal(start(), "");
  writeFileSync(join(dir, "MEMORY.md"), line(200));
  assert.equal(start(), "");
  writeFileSync(join(dir, "MEMORY.md"), line(230));
  assert.match(start(), /30 righe su 230 non vengono lette/);
  assert.match(auditInstructions({ cwd: dir, files: [], memoryDir: dir })[0]!.message, /MEMORY\.md è troppo lungo/);
  assert.equal(memoryIndexNotice(undefined), "");
  assert.equal(indexOverflow(line(200)), undefined);
  assert.match(truncatedIndex(line(230)), /troncato a 200 righe: 30 righe non mostrate/);
});
