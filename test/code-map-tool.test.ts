import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ToolContext } from "../src/core/types.js";
import { builtinTools, codeMapTool } from "../src/tools/builtin.js";
import { applyBuild, buildCodeMap, emptyState, upsertNote, CodeWikiError } from "../src/gobidgroup/code-wiki-model.js";
import { stateCandidates } from "../src/gobidgroup/code-wiki-graph.js";
import { closeCodeWikiCapsules } from "../src/gobidgroup/code-wiki-store.js";

const FILES = [
  { path: "src/auth/token.ts", source: "import { hashKey } from '../util/hash.js';\nexport function verifyToken(raw: string): boolean { return !!hashKey(raw); }\nfunction internal() {}\n" },
  { path: "src/util/hash.ts", source: "export function hashKey(value: string): string { return value; }\n" },
  { path: "src/billing/invoice.ts", source: "export class InvoiceBuilder {}\n" },
  { path: "test/token.test.ts", source: "import { verifyToken } from '../src/auth/token.js';\n" },
];

test("code map: la query sceglie i file pertinenti e i vicini diretti", () => {
  const build = buildCodeMap(FILES, { query: "verifyToken" });
  const ids = new Set(build.nodes.map((node) => node.id));
  assert.equal(build.matched, 2);
  assert.ok(ids.has("src/auth/token.ts#verifyToken"));
  assert.ok(ids.has("src/util/hash.ts"), "il file importato entra come vicino");
  assert.ok(!ids.has("src/billing/invoice.ts"), "i file non pertinenti restano fuori");
  assert.ok(!ids.has("src/auth/token.ts#internal"), "di base solo l'API esportata");
  assert.ok(build.edges.some((edge) => edge.kind === "tests" && edge.from === "test/token.test.ts" && edge.to === "src/auth/token.ts"));
  assert.ok(build.edges.some((edge) => edge.kind === "imports" && edge.to === "src/util/hash.ts"));
});

test("code wiki: le note vanno ancorate a nodi esistenti e diventano archi del grafo", () => {
  const state = applyBuild(emptyState("r", "/r", 0), buildCodeMap(FILES), { root: "", merge: false, query: "", truncated: false, now: 1 });
  assert.throws(() => upsertNote(state, { title: "x", body: "y", anchors: ["src/nope.ts"] }, 2), CodeWikiError);
  const { state: next, note } = upsertNote(state, { title: "Flusso del login", body: "Il token passa da hashKey.", anchors: ["src/auth/token.ts#verifyToken"], tags: ["flusso"] }, 2);
  assert.equal(note.id, "wiki:flusso-del-login");
  const pool = stateCandidates(next);
  const sym = pool.find((item) => item.id === "src/auth/token.ts#verifyToken")!;
  const wiki = pool.find((item) => item.id === note.id)!;
  assert.ok(sym.links.includes(note.id) && wiki.links.includes(sym.id));
  const rebuilt = applyBuild(next, buildCodeMap(FILES, { query: "invoice" }), { root: "", merge: true, query: "invoice", truncated: false, now: 3 });
  assert.equal(rebuilt.notes.length, 1);
});

test("tool code_map: build, note, search a grafo e node", async (t) => {
  const cwd = mkdtempSync(join(tmpdir(), "code-map-tool-"));
  const config = mkdtempSync(join(tmpdir(), "code-map-cfg-"));
  t.after(() => { closeCodeWikiCapsules(); rmSync(cwd, { recursive: true, force: true }); rmSync(config, { recursive: true, force: true }); });
  for (const file of FILES) { mkdirSync(join(cwd, file.path, ".."), { recursive: true }); writeFileSync(join(cwd, file.path), file.source); }
  const ctx: ToolContext = { cwd, signal: new AbortController().signal, confirm: async () => true, env: { ...process.env, TALOS_CONFIG_DIR: config } };
  const run = async (input: Record<string, unknown>) => {
    const out = await codeMapTool.handler(input, ctx);
    return typeof out === "string" ? { output: out, isError: false } : { output: String(out.output ?? ""), isError: Boolean(out.isError) };
  };

  assert.match((await run({ action: "search", query: "token" })).output, /nessuna code map nel progetto/);
  const built = await run({ action: "build" });
  assert.equal(built.isError, false, built.output);
  assert.match(built.output, /3 file|4 file/);

  const secret = await run({ action: "note", title: "chiave", body: "API_KEY=sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789", anchors: ["src/util/hash.ts"] });
  assert.equal(secret.isError, true);

  const noted = await run({ action: "note", title: "Perche la password non tocca il disco", body: "Il segreto viene solo confrontato in memoria con una funzione a tempo costante.", anchors: ["src/util/hash.ts#hashKey"], tags: ["invariante"] });
  assert.equal(noted.isError, false, noted.output);

  const found = await run({ action: "search", query: "tempo costante" });
  assert.match(found.output, /wiki:perche-la-password-non-tocca-il-disco/);
  assert.match(found.output, /src\/util\/hash\.ts/);

  const node = await run({ action: "node", id: "src/util/hash.ts#hashKey" });
  assert.match(node.output, /note della wiki su questo punto/);
  assert.match(node.output, /tempo costante/);

  const listed = await run({ action: "notes", tags: ["invariante"] });
  assert.match(listed.output, /wiki:perche-la-password/);
  assert.equal((await run({ action: "unnote", id: "wiki:perche-la-password-non-tocca-il-disco" })).isError, false);
  assert.match((await run({ action: "status" })).output, /wiki: 0 note/);
});

test("code_map e' un builtin con capability code.map", () => {
  const tool = builtinTools.find((item) => item.name === "code_map");
  assert.ok(tool);
  assert.ok(tool.capabilities?.includes("code.map"));
});

test("code map: il codice dentro stringhe, template e commenti non diventa un simbolo", () => {
  const source = [
    "import { real } from './real.js';",
    "// export function nelCommento() {}",
    "const fixture = \"export function finta(): void {}\";",
    "const tpl = `export class Templata {}`;",
    "const re = /export function regex/;",
    "export function vera(a: string): string { return a + \"'\"; } // l'apostrofo non apre una stringa",
    "export const dopo = 1;",
  ].join("\n");
  const build = buildCodeMap([{ path: "src/a.ts", source }, { path: "src/real.ts", source: "export const real = 1;\n" }]);
  const names = build.nodes.filter((node) => node.kind === "symbol" && node.file === "src/a.ts").map((node) => node.label).sort();
  assert.deepEqual(names, ["dopo", "vera"]);
  assert.equal(build.nodes.find((node) => node.label === "vera")!.line, 6, "le righe restano giuste");
  assert.ok(build.edges.some((edge) => edge.kind === "imports" && edge.to === "src/real.ts"), "gli import restano letti");
});

test("code map: merge sostituisce i file riletti senza lasciare simboli vecchi", () => {
  const first = applyBuild(emptyState("r", "/r", 0), buildCodeMap(FILES), { root: "", merge: false, query: "", truncated: false, now: 1 });
  const changed = FILES.map((file) => file.path === "src/util/hash.ts" ? { ...file, source: "export function digest(v: string): string { return v; }\n" } : file);
  const next = applyBuild(first, buildCodeMap(changed, { query: "digest" }), { root: "", merge: true, query: "digest", truncated: false, now: 2 });
  const ids = new Set(next.nodes.map((node) => node.id));
  assert.ok(ids.has("src/util/hash.ts#digest"));
  assert.ok(!ids.has("src/util/hash.ts#hashKey"), "il simbolo rinominato esce");
  assert.ok(ids.has("src/billing/invoice.ts#InvoiceBuilder"), "i file non riletti restano");
  assert.ok(next.edges.every((edge) => ids.has(edge.from) && ids.has(edge.to)), "nessun arco verso nodi spariti");
});

test("python: simboli, metodi, import assoluti e relativi risolti ai file del progetto", () => {
  const files = [
    { path: "backend/app/core/auth.py", source: "\"\"\"Auth.\n\ndef finta(): pass\n\"\"\"\nfrom app.db.session import get_db\n\nSECRET_NAME = 'x'\n\nclass TokenError(Exception):\n    def explain(self) -> str:\n        return 'no'\n\nasync def decode_access_token(\n    raw: str,\n) -> dict:\n    return {}\n" },
    { path: "backend/app/db/session.py", source: "def get_db():\n    pass\n" },
    { path: "backend/app/api/deps.py", source: "from ..core.auth import decode_access_token\n" },
    { path: "backend/tests/test_auth.py", source: "from app.core.auth import decode_access_token\n" },
  ];
  const build = buildCodeMap(files);
  const labels = build.nodes.filter((node) => node.file === "backend/app/core/auth.py" && node.kind === "symbol").map((node) => node.label).sort();
  assert.deepEqual(labels, ["SECRET_NAME", "TokenError", "TokenError.explain", "decode_access_token"]);
  const has = (from: string, to: string, kind: string) => build.edges.some((edge) => edge.from === from && edge.to === to && edge.kind === kind);
  assert.ok(has("backend/app/core/auth.py", "backend/app/db/session.py", "imports"), "import assoluto risolto per suffisso");
  assert.ok(has("backend/app/api/deps.py", "backend/app/core/auth.py", "imports"), "import relativo risolto");
  assert.ok(has("backend/tests/test_auth.py", "backend/app/core/auth.py", "tests"), "il test copre il modulo");
  assert.match(build.nodes.find((node) => node.label === "decode_access_token")!.signature!, /raw: str/);
});

test("tool code_map: piu' mappe, list, cartella aggiunta anche fuori dalla base, remove", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "code-map-multi-"));
  const config = mkdtempSync(join(tmpdir(), "code-map-multi-cfg-"));
  t.after(() => { closeCodeWikiCapsules(); rmSync(root, { recursive: true, force: true }); rmSync(config, { recursive: true, force: true }); });
  const write = (path: string, source: string) => { mkdirSync(join(root, path, ".."), { recursive: true }); writeFileSync(join(root, path), source); };
  write("shop/frontend/src/api.ts", "export function loadOrders() {}\n");
  write("shop/backend/app/orders.py", "def list_orders():\n    pass\n");
  write("blog/src/post.ts", "export class Post {}\n");
  const ctx: ToolContext = { cwd: root, signal: new AbortController().signal, confirm: async () => true, env: { ...process.env, TALOS_CONFIG_DIR: config } };
  const run = async (input: Record<string, unknown>) => {
    const out = await codeMapTool.handler(input, ctx);
    return typeof out === "string" ? { output: out, isError: false } : { output: String(out.output ?? ""), isError: Boolean(out.isError) };
  };

  assert.match((await run({ action: "list" })).output, /nessuna code map/);
  const front = await run({ action: "build", path: "shop/frontend", map: "shop" });
  assert.equal(front.isError, false, front.output);
  assert.equal((await run({ action: "note", map: "shop", title: "Ordini lato client", body: "carica gli ordini", anchors: ["src/api.ts#loadOrders"] })).isError, false);

  const back = await run({ action: "build", path: "shop/backend", map: "shop" });
  assert.equal(back.isError, false, back.output);
  assert.match(back.output, /differenza file nella mappa: \+1/);
  assert.match(back.output, /base spostata/);
  const node = await run({ action: "node", map: "shop", id: "frontend/src/api.ts#loadOrders" });
  assert.match(node.output, /Ordini lato client/, "la nota segue il simbolo dopo il cambio di base");
  assert.equal((await run({ action: "node", map: "shop", id: "backend/app/orders.py#list_orders" })).isError, false);

  assert.equal((await run({ action: "build", path: "blog" })).isError, false);
  const listed = await run({ action: "list" });
  assert.match(listed.output, /shop: .*cartelle backend, frontend/);
  assert.match(listed.output, /blog: /);
  assert.match((await run({ action: "search", path: "blog", query: "post" })).output, /mappa "blog"/);
  assert.match((await run({ action: "search", query: "post" })).output, /nessuna mappa copre|Scegline una/);

  const removed = await run({ action: "remove", map: "shop", path: "shop/backend" });
  assert.match(removed.output, /cartella backend tolta/);
  assert.match((await run({ action: "status", map: "shop" })).output, /wiki: 1 note/);
  assert.match((await run({ action: "remove", map: "blog" })).output, /mappa "blog" eliminata/);
  assert.doesNotMatch((await run({ action: "list" })).output, /blog:/);
});
