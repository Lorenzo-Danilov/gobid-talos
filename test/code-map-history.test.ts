import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { applyBuild, buildCodeMap, emptyState, stampsOf, type CodeWikiState } from "../src/gobidgroup/code-wiki-model.js";
import { readHistory } from "../src/gobidgroup/code-wiki-history.js";
import { refreshLine, refreshState, withHistory } from "../src/gobidgroup/code-wiki-refresh.js";
import { closeCodeWikiCapsules, scanSources, searchGraph } from "../src/gobidgroup/code-wiki-store.js";

const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", ["-c", "user.name=test", "-c", "user.email=test@example.invalid", "-c", "commit.gpgsign=false", ...args], { cwd, stdio: "pipe" });

function put(dir: string, files: Record<string, string>): void {
  for (const [path, text] of Object.entries(files)) { mkdirSync(dirname(join(dir, path)), { recursive: true }); writeFileSync(join(dir, path), text); }
}

function commit(dir: string, message: string, files: Record<string, string>): void {
  put(dir, files);
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", message);
}

function build(base: string): CodeWikiState {
  const { files } = scanSources(base);
  return withHistory(applyBuild(emptyState("m", base, 1), buildCodeMap(files), { root: "", merge: false, query: "", truncated: false, now: 1, stamps: stampsOf(files) }));
}

function inRepo(fn: (dir: string, search: (state: CodeWikiState, query: string) => string[]) => void, init = true): void {
  const dir = mkdtempSync(join(tmpdir(), "code-map-history-"));
  const maps = mkdtempSync(join(tmpdir(), "code-map-history-maps-"));
  try {
    if (init) git(dir, "init", "-q");
    fn(dir, (state, query) => searchGraph(join(maps, "m.talosmem"), state, query, 5).results.map((item) => item.candidate.id));
  } finally { closeCodeWikiCapsules(); for (const path of [dir, maps]) rmSync(path, { recursive: true, force: true }); }
}

test("storia: le parole di un commit portano al file che ha cambiato, il commit non compare", () => inRepo((dir, search) => {
  commit(dir, "avvio", { "src/kx.ts": "export const kx = 1;\n", "src/other.ts": "export const other = 1;\n", "src/more.ts": "export const more = 1;\n" });
  commit(dir, "fix(checkout): carrello svuotato dopo il rinnovo (#12)", { "src/kx.ts": "export const kx = 2;\n" });
  const state = build(dir);
  assert.deepEqual(state.history?.commits.map((item) => item.subject), ["checkout carrello svuotato dopo il rinnovo", "avvio"]);
  const found = search(state, "carrello svuotato");
  assert.equal(found[0], "src/kx.ts");
  assert.ok(found.every((id) => !id.startsWith("commit:")));
}));

test("storia: un commit nuovo entra da solo e non viene annunciato come file cambiato", () => inRepo((dir, search) => {
  commit(dir, "avvio", { "src/kx.ts": "export const kx = 1;\n", "src/other.ts": "export const other = 1;\n" });
  const state = build(dir);
  assert.equal(refreshState(state, { now: 2 }), undefined);
  git(dir, "commit", "-q", "--allow-empty", "-m", "vuoto");
  const empty = refreshState(state, { now: 3 })!;
  assert.equal(refreshLine(empty.summary), undefined);
  commit(dir, "fatture duplicate a fine mese", { "src/other.ts": "export const other = 2;\n" });
  const next = refreshState(empty.state, { now: 4 })!;
  assert.deepEqual(next.summary.changed, ["src/other.ts"]);
  assert.equal(search(next.state, "fatture duplicate")[0], "src/other.ts");
}));

test("storia: i percorsi partono dalla base anche in una sottocartella", () => inRepo((dir) => {
  commit(dir, "pagamenti lenti", { "packages/app/src/pay.ts": "export const pay = 1;\n", "docs/x.md": "x" });
  commit(dir, "solo documenti", { "docs/x.md": "y" });
  const history = readHistory(join(dir, "packages/app"))!;
  assert.deepEqual(history.commits.map((item) => [item.subject, item.files]), [["pagamenti lenti", ["src/pay.ts"]]]);
}));

test("storia: fuori i commit enormi, quelli con un segreto e i file nascosti", () => inRepo((dir) => {
  commit(dir, "riformatta tutto", Object.fromEntries(Array.from({ length: 21 }, (_, i) => [`f${i}.ts`, "export {};\n"])));
  commit(dir, `usa ghp_${"a1B2c3D4e5".repeat(4).slice(0, 36)}`, { "f1.ts": "export const a = 1;\n" });
  commit(dir, "tocca due file", { "f2.ts": "export const a = 1;\n", "segreto.ts": "export const s = 1;\n" });
  const history = readHistory(dir, undefined, (path) => !path.endsWith("segreto.ts"))!;
  assert.deepEqual(history.commits.map((item) => [item.subject, item.files]), [["tocca due file", ["f2.ts"]]]);
}));

test("storia: senza git la mappa funziona come prima", () => inRepo((dir, search) => {
  put(dir, { "src/pagamento.ts": "export function pagamento() {}\n" });
  const state = build(dir);
  assert.equal(state.history, undefined);
  assert.equal(refreshState(state, { now: 2 }), undefined);
  assert.ok(search(state, "pagamento").some((id) => id.startsWith("src/pagamento.ts")));
}, false));

test("storia: spostata la base, la storia vecchia non si usa e si rilegge", () => inRepo((dir) => {
  commit(dir, "avvio", { "src/kx.ts": "export const kx = 1;\n" });
  const history = readHistory(join(dir, "src"))!;
  assert.equal(readHistory(join(dir, "src"), history), history);
  assert.deepEqual(readHistory(dir, history)!.commits[0]!.files, ["src/kx.ts"]);
}));
