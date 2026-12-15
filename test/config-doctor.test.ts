import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runConfigDoctor, doctorLines, missingReferencedPaths } from "../src/core/config-doctor.js";

const project = () => {
  const cwd = mkdtempSync(join(tmpdir(), "doctor-"));
  mkdirSync(join(cwd, "src"));
  writeFileSync(join(cwd, "src", "main.ts"), "");
  return cwd;
};

test("trova i percorsi citati nelle istruzioni che non esistono piu'", () => {
  const cwd = project();
  const text = "Parti da `src/main.ts`, poi `src/vecchio.ts` e `docs/guida.md`. Ignora `https://x.it/a.md` e `src/*.ts` e `/etc/hosts.txt`.";
  assert.deepEqual(missingReferencedPaths(text, cwd), ["src/vecchio.ts", "docs/guida.md"]);
});

test("runConfigDoctor riporta provider, MCP, hook, skill e istruzioni", () => {
  const cwd = project();
  const findings = runConfigDoctor({
    cwd, model: "claude-code/m", providerConfigured: false,
    mcp: { configured: ["ok", "giu", "login", "spento"], connected: name => name === "ok",
      errors: new Map([["giu", "connessione rifiutata"]]), authRequired: new Map([["login", true]]), disabled: ["spento"] },
    hookErrors: [{ scope: "project", error: "JSON non valido" }], hookCount: 0,
    skills: [{ name: "buona" }, { name: "rotta", frontmatterProblem: "description mancante" }],
    instructionFiles: [{ path: "AGENTS.md", text: "vedi `src/sparito.ts`" }, { path: "CLAUDE.md", text: "vedi `src/main.ts`" }],
  });
  const byArea = (area: string) => findings.filter(f => f.area === area);
  assert.equal(byArea("provider")[0]!.level, "error");
  assert.deepEqual(byArea("mcp").map(f => f.message.split(":")[0]), ["giu", "login"]);
  assert.match(byArea("mcp")[1]!.message, /accesso richiesto/);
  assert.equal(byArea("hook")[0]!.level, "error");
  assert.match(byArea("skill")[0]!.message, /rotta: description mancante/);
  assert.equal(byArea("istruzioni").length, 1);
  assert.match(byArea("istruzioni")[0]!.message, /AGENTS\.md.*src\/sparito\.ts/);
  const lines = doctorLines(findings);
  assert.match(lines[0]!, /2 errori, 4 avvisi/);
});

test("una configurazione sana dice che non ci sono problemi", () => {
  const findings = runConfigDoctor({ cwd: project(), model: "m", providerConfigured: true, hookErrors: [], hookCount: 2, skills: [], instructionFiles: [] });
  assert.ok(findings.every(f => f.level === "ok"));
  assert.equal(doctorLines(findings)[0], "nessun problema trovato");
});
