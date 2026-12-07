import { normalizeMcpToolResult, textFromMcpToolResult } from "../src/mcp/protocol.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Session } from "../src/core/session.js";
import { editTool, lsTool, writeTool, findEditMatch } from "../src/tools/builtin.js";
import { writeFileSync, readFileSync } from "node:fs";
import type { ToolContext } from "../src/core/types.js";

function tmp(): string {
  return mkdtempSync(join(tmpdir(), "talos-"));
}

const allow: ToolContext = {
  cwd: process.cwd(),
  signal: new AbortController().signal,
  confirm: async () => true,
};

test("session: history lineare segue la catena padre", () => {
  const s = Session.create(tmp());
  s.append({ role: "user", content: [{ type: "text", text: "a" }] });
  s.append({ role: "assistant", content: [{ type: "text", text: "b" }] });
  const h = s.history();
  assert.equal(h.length, 2);
  assert.equal(h[0]?.role, "user");
  assert.equal(h[1]?.role, "assistant");
});

test("session: checkout su un nodo crea un branch", () => {
  const s = Session.create(tmp());
  const first = s.append({ role: "user", content: [{ type: "text", text: "1" }] });
  s.append({ role: "assistant", content: [{ type: "text", text: "2" }] });
  assert.ok(s.checkout(first.id));
  s.append({ role: "assistant", content: [{ type: "text", text: "3" }] });
  const texts = s.history().map((m) =>
    m.content.map((p) => (p.type === "text" ? p.text : "")).join(""),
  );
  assert.deepEqual(texts, ["1", "3"]);
  assert.equal(s.tree().length, 3);
});

test("session: persistenza e reload ricostruiscono l'albero", () => {
  const dir = tmp();
  const s = Session.create(dir, "sx");
  s.append({ role: "user", content: [{ type: "text", text: "ciao" }] });
  const reloaded = Session.load(dir, "sx");
  assert.equal(reloaded.history().length, 1);
});

test("tool edit: rifiuta old_string non univoca", async () => {
  const out = await editTool.handler(
    { path: "package.json", old_string: '"', new_string: "'" },
    allow,
  );
  assert.match(errorText(out), /unica|non trovata/);
});

test("tool list_dir: path LIBERI di default (nessun confinamento)", async () => {
  const out = await lsTool.handler({ path: ".." }, {
    ...allow,
    cwd: join(process.cwd(), "src"),
  });
  assert.doesNotMatch(out, /fuori dalle radici/);
});

test("tool list_dir: confina solo con TALOS_CONFINE_FS=1", async () => {
  const prev = process.env["TALOS_CONFINE_FS"];
  process.env["TALOS_CONFINE_FS"] = "1";
  try {
    const out = await lsTool.handler({ path: "../../.." }, {
      ...allow,
      cwd: join(process.cwd(), "src"),
    });
    assert.match(errorText(out), /fuori dalle radici/);
  } finally {
    if (prev === undefined) delete process.env["TALOS_CONFINE_FS"];
    else process.env["TALOS_CONFINE_FS"] = prev;
  }
});

test("findEditMatch: il '$' nel new_string resta letterale (ramo exact)", () => {
  const cur = "readonly promptPrice?: number; // PLACEHOLDER token (prompt)\n";
  const next = "readonly promptPrice?: number; // USD per 1M $$ $1 $& $` token (prompt)\n";
  const m = findEditMatch(cur, "PLACEHOLDER", "USD per 1M $$ $1 $& $`");
  assert.notEqual(typeof m, "string", "deve trovare il match unico");
  if (typeof m === "string") return;
  assert.equal(m.via, "exact");
  assert.equal(m.result, next);
  assert.match(m.result, /\$\$ \$1 \$& \$`/);
});

test("findEditMatch: '$' letterale anche nel ramo eol (file CRLF)", () => {
  const cur = "alpha\r\nLINE\r\nomega\r\n";
  const m = findEditMatch(cur, "LINE", "x $$ $1 y");
  assert.notEqual(typeof m, "string");
  if (typeof m === "string") return;
  assert.equal(m.result, "alpha\r\nx $$ $1 y\r\nomega\r\n");
});

test("editTool: scrive '$' letterale su file (regressione 'dollaro consumato')", async () => {
  const dir = tmp();
  const file = join(dir, "f.ts");
  writeFileSync(file, "const c = MARK; // nota\n", "utf8");
  const out = await editTool.handler(
    { path: file, old_string: "MARK", new_string: "price /* per 1M $$ $1 */" },
    allow,
  );
  assert.match(out, /modificato/);
  assert.equal(readFileSync(file, "utf8"), "const c = price /* per 1M $$ $1 */; // nota\n");
});

const NUL = String.fromCharCode(0);

test("writeTool: rimuove i byte NUL dal contenuto e lo dichiara", async () => {
  const dir = tmp();
  const file = join(dir, "nul.ts");
  const out = await writeTool.handler({ path: file, content: `ciao${NUL}();` }, allow);
  assert.match(out, /scritto/);
  assert.match(out, /rimossi 1 byte NUL/);
  assert.equal(readFileSync(file, "utf8"), "ciao();");
});

test("editTool: NUL negli argomenti ignorato e dichiarato, il match riesce", async () => {
  const dir = tmp();
  const file = join(dir, "g.ts");
  writeFileSync(file, "prima(); dopo();\n", "utf8");
  const out = await editTool.handler(
    { path: file, old_string: `prima${NUL}();`, new_string: `PRIMA${NUL}();` },
    allow,
  );
  assert.match(out, /modificato/);
  assert.match(out, /byte NUL rimossi dagli argomenti/);
  assert.equal(readFileSync(file, "utf8"), "PRIMA(); dopo();\n");
});

test("editTool: file con NUL rifiutato con errore chiaro, e resta intatto", async () => {
  const dir = tmp();
  const file = join(dir, "bin.ts");
  writeFileSync(file, `testo${NUL}rotto`, "utf8");
  const out = await editTool.handler({ path: file, old_string: "testo", new_string: "x" }, allow);
  assert.match(errorText(out), /byte NUL/);
  assert.equal(readFileSync(file, "utf8"), `testo${NUL}rotto`);
});
function errorText(value: unknown): string {
  const result = normalizeMcpToolResult(value);
  assert.equal(result.isError, true);
  return textFromMcpToolResult(result);
}

test("editTool: edits applica piu' sostituzioni in ordine, tutte o nessuna", async () => {
  const dir = tmp();
  const file = join(dir, "multi.ts");
  writeFileSync(file, "const a = 1;\nconst b = 2;\n", "utf8");
  const out = await editTool.handler({ path: file, edits: [
    { old_string: "a = 1", new_string: "a = 10" },
    { old_string: "a = 10;\nconst b", new_string: "a = 10;\nconst bb" },
  ] }, allow);
  assert.match(String(out), /modificato: .*\(2 modifiche\)/);
  assert.equal(readFileSync(file, "utf8"), "const a = 10;\nconst bb = 2;\n");

  const failed = await editTool.handler({ path: file, edits: [
    { old_string: "a = 10", new_string: "a = 99" },
    { old_string: "manca", new_string: "x" },
  ] }, allow);
  assert.match(textFromMcpToolResult(normalizeMcpToolResult(failed)), /edits\[1\]: errore: old_string non trovata/);
  assert.equal(readFileSync(file, "utf8"), "const a = 10;\nconst bb = 2;\n", "nessuna modifica parziale");
});
