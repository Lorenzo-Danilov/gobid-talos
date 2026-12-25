import { test } from "node:test";
import assert from "node:assert/strict";
import { fileMutationInput } from "../src/tools/file-mutation-input.js";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { editNotebook, renderNotebook } from "../src/tools/notebook.js";
import { editTool, findEditMatch, readTool } from "../src/tools/builtin.js";
import type { ToolContext } from "../src/core/types.js";

type Cell = Record<string, unknown>;
const lines = (source: string): string[] => source.match(/[^\n]*\n|[^\n]+/g) ?? [];
const code = (id: string, source: string, outputs: unknown[] = [], run: number | null = null): Cell => ({ cell_type: "code", execution_count: run, id, metadata: {}, outputs, source: lines(source) });
const words = (id: string, source: string): Cell => ({ cell_type: "markdown", id, metadata: {}, source: lines(source) });
const notebook = (cells: readonly Cell[]) => ({ cells, metadata: { kernelspec: { display_name: "Python 3", language: "python", name: "python3" } }, nbformat: 4, nbformat_minor: 5 });
const saved = (value: unknown): string => JSON.stringify(value, null, 1) + "\n";
const CELLS = [
  words("titolo", "# Vendite\nperché calano"),
  code("a1", "import math\nx = 1\nprint(x)", [{ name: "stdout", output_type: "stream", text: ["1\n"] }], 3),
  code("b2", "x = 1\nplot(x)", [{ data: { "image/png": "A".repeat(4096), "text/plain": ["<Figure>"] }, metadata: {}, output_type: "display_data" },
    { ename: "ValueError", evalue: "no", output_type: "error", traceback: ["\u001b[31mValueError\u001b[0m: no"] }]),
];
const edited = (text: string, edit: Cell): string => { const outcome = editNotebook(text, edit, findEditMatch); assert.ok(typeof outcome !== "string", String(outcome)); return outcome.result; };
const refused = (text: string, edit: Cell): string => { const outcome = editNotebook(text, edit, findEditMatch); assert.equal(typeof outcome, "string"); return outcome as string; };

test("cells are shown in order, with readable results and without image data", () => {
  const view = renderNotebook(saved(notebook(CELLS)))!;
  assert.match(view, /^notebook: 3 celle · Python 3/);
  assert.ok(view.indexOf("cella 1 · markdown · id titolo") < view.indexOf("cella 2 · codice · id a1 · eseguita [3]"));
  assert.ok(view.includes("import math\nx = 1\nprint(x)\n── risultato della cella 2\n1"));
  assert.match(view, /\[immagine image\/png, 4 KB\]\n<Figure>\nValueError: no/);
  assert.doesNotMatch(view, /AAAA|\u001b/);
  assert.equal(renderNotebook("{rotto"), undefined);
  assert.equal(renderNotebook('{"nbformat":3,"worksheets":[]}'), undefined);
});

test("only the chosen cell changes, byte for byte", () => {
  const before = saved(notebook(CELLS)).replace('"metadata": {},\n   "source": [\n    "# Vendite', '"metadata": {"peso": 1.0, "grande": 12345678901234567890},\n   "source": [\n    "# Vendite');
  const after = edited(before, { cell: "3", old_string: "x = 1", new_string: "x = 2\ny = \"è\"" });
  assert.equal(after, before.replace('"x = 1\\n",\n    "plot(x)"', '"x = 2\\n",\n    "y = \\"è\\"\\n",\n    "plot(x)"'));
  assert.match(after, /"peso": 1\.0, "grande": 12345678901234567890/);
  assert.equal(edited(before, { cell: "b2", old_string: "x = 1", new_string: "x = 2\ny = \"è\"" }), after);
});

test("without a cell the text must belong to one cell only", () => {
  const text = saved(notebook(CELLS));
  assert.match(refused(text, { old_string: "x = 1", new_string: "x = 2" }), /nelle celle 2, 3/);
  assert.match(edited(text, { old_string: "import math\nx = 1", new_string: "x = 5" }), /"x = 5\\n",\n {4}"print\(x\)"/);
  assert.match(edited(text, { old_string: "\"display_name\": \"Python 3\"", new_string: "\"display_name\": \"Python 3.12\"" }), /Python 3\.12/);
  assert.match(refused(text, { old_string: "\"nbformat\": 4,", new_string: "\"nbformat\": 4" }), /illeggibile/);
  assert.match(refused(text, { cell: "9", old_string: "x", new_string: "y" }), /cella 9 non trovata, il notebook ne ha 3/);
  assert.match(refused(text, { cell_action: "delete" }), /indica la cella/);
  assert.match(refused("{rotto", { cell: "1", old_string: "a", new_string: "b" }), /non e' JSON valido/);
});

test("the way the file was written is kept: indentation, line ends, escapes, compact form, plain string", () => {
  const value = notebook([words("m", "città"), code("c", "a = 1\nb = 2")]);
  const next = notebook([words("m", "città"), code("c", "a = 'ù'\nb = 2")]);
  const change = { cell: "c", old_string: "a = 1", new_string: "a = 'ù'" };
  const ascii = (text: string): string => text.replace(/[\u0080-\uffff]/g, char => "\\u" + char.charCodeAt(0).toString(16).padStart(4, "0"));
  const crlf = (text: string): string => text.replace(/\n/g, "\r\n");
  for (const write of [(item: unknown) => JSON.stringify(item, null, 4), (item: unknown) => JSON.stringify(item, null, "\t") + "\n", (item: unknown) => ascii(saved(item)), (item: unknown) => crlf(saved(item)), (item: unknown) => "\uFEFF" + saved(item)]) assert.equal(edited(write(value), change), write(next));
  assert.deepEqual(JSON.parse(edited(JSON.stringify(value), change)), next);
  const plain = { ...value, cells: [{ ...code("c", ""), source: "a = 1\nb = 2" }] };
  assert.equal(edited(saved(plain), change), saved({ ...plain, cells: [{ ...code("c", ""), source: "a = 'ù'\nb = 2" }] }));
});

test("random notebooks: every operation gives exactly what Jupyter would save", () => {
  let seed = 7;
  const pick = (count: number): number => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor(seed / 65536) % count; };
  const pieces = ["x = 1\n", "\n", "print(\"a\\n\")", "# è {}[],: \"\\", "]}", "\t\\\"", "🚀\n", "def f():\n    return 'x'\n"];
  const source = (): string => Array.from({ length: pick(5) }, () => pieces[pick(pieces.length)]!).join("");
  for (let round = 0; round < 600; round += 1) {
    const cells = Array.from({ length: pick(5) }, (_, index) => pick(2) ? code(`c${index}`, source(), pick(2) ? [{ name: "stdout", output_type: "stream", text: [source()] }] : []) : words(`c${index}`, source()));
    const text = saved(notebook(cells)), at = pick(cells.length + 1), next = source(), type = pick(2) ? "code" : "markdown";
    const inserted = edited(text, { cell: String(at), cell_action: "insert", cell_type: type, new_string: next });
    const id = (JSON.parse(inserted) as { cells: Cell[] }).cells[at]!["id"] as string;
    assert.match(id, /^[0-9a-f]{8}$/);
    assert.equal(inserted, saved(notebook(cells.toSpliced(at, 0, type === "code" ? code(id, next) : words(id, next)))));
    assert.equal(edited(inserted, { cell: id, cell_action: "delete" }), text);
    if (at === cells.length) continue;
    assert.equal(edited(text, { cell: String(at + 1), cell_action: "replace", new_string: next }), saved(notebook(cells.with(at, { ...cells[at]!, source: lines(next) }))));
    assert.equal(edited(text, { cell: String(at + 1), cell_action: "delete" }), saved(notebook(cells.toSpliced(at, 1))));
  }
});

test("read_file and edit_file work on cells, and ask before writing", async t => {
  const cwd = mkdtempSync(join(tmpdir(), "quaderno-")), path = join(cwd, "analisi.ipynb"); t.after(() => rmSync(cwd, { recursive: true, force: true }));
  let allowed = true; const asked: string[] = [];
  const ctx = { cwd, env: {}, signal: new AbortController().signal, confirm: async (name: string) => { asked.push(name); return allowed; } } as unknown as ToolContext;
  const heavy = code("foto", "mostra()", [{ data: { "image/png": "A".repeat(3_000_000) }, metadata: {}, output_type: "display_data" }]);
  writeFileSync(path, saved(notebook([...CELLS, heavy])));
  const view = String(await readTool.handler({ path: "analisi.ipynb" }, ctx));
  assert.match(view, /cella 4 · codice · id foto\nmostra\(\)/); assert.ok(view.length < 2_000);
  const outcome = await editTool.handler({ path: "analisi.ipynb", edits: [{ cell: "a1", old_string: "x = 1", new_string: "x = 9" }, { cell: "1", cell_action: "insert", cell_type: "markdown", new_string: "## Dati" }, { cell: "b2", cell_action: "delete" }] }, ctx);
  assert.match(String(outcome), /^modificato: analisi\.ipynb \(3 modifiche\) \(cella 2, i risultati salvati sono di prima della modifica; nuova cella 2; eliminata la cella 4\)/);
  assert.deepEqual((JSON.parse(readFileSync(path, "utf8")) as { cells: Cell[] }).cells.map(cell => (cell["source"] as string[]).join("")), ["# Vendite\nperché calano", "## Dati", "import math\nx = 9\nprint(x)", "mostra()"]);
  assert.deepEqual(asked, ["edit_file"]);
  allowed = false; const untouched = readFileSync(path, "utf8");
  assert.match(JSON.stringify(await editTool.handler({ path: "analisi.ipynb", cell: "1", cell_action: "delete" }, ctx)), /rifiutata/);
  assert.match(JSON.stringify(await editTool.handler({ path: "analisi.ipynb", cell: "1", cell_action: "replace" }, ctx)), /obbligatorie/);
  assert.match(JSON.stringify(await editTool.handler({ path: "altro.ts", cell_action: "delete" }, ctx)), /obbligatorie/);
  assert.equal(readFileSync(path, "utf8"), untouched);
});

test("the agent accepts whole-cell edits without old_string, only on notebooks", () => {
  assert.equal(fileMutationInput("edit_file", { path: "a.ipynb", cell: "1", cell_action: "delete" }).path, "a.ipynb");
  assert.equal(fileMutationInput("edit_file", { path: "a.ipynb", edits: [{ cell: "1", cell_action: "insert", new_string: "x" }] }).path, "a.ipynb");
  assert.throws(() => fileMutationInput("edit_file", { path: "a.ts", cell_action: "delete" }), /obbligatorie/);
  assert.throws(() => fileMutationInput("edit_file", { path: "a.ipynb", cell: "1", cell_action: "replace" }), /obbligatorie/);
});
