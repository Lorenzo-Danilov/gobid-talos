import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EndsBuffer, keepEnds } from "../src/tools/head-tail.js";
import { paginateEnds, isPaginated, pageStore } from "../src/tools/pagination.js";
import { unattendedEnvironment } from "../src/tools/unattended-env.js";
import { bashTool } from "../src/tools/builtin.js";

test("i comandi non aspettano risposte e le scelte di chi usa Talos restano valide", () => {
  const env = unattendedEnvironment({ PATH: "/bin", GIT_EDITOR: "nano", PAGER: "" });
  assert.equal(env["GIT_TERMINAL_PROMPT"], "0");
  assert.equal(env["DEBIAN_FRONTEND"], "noninteractive");
  assert.equal(env["GIT_EDITOR"], "nano");
  assert.equal(env["PAGER"], "");
  assert.equal(env["PATH"], "/bin");
});

test("keepEnds conserva inizio e fine e conta il testo tolto", () => {
  const text = "INIZIO" + "x".repeat(10_000) + "FINE";
  const cut = keepEnds(text, 1000);
  assert.ok(cut.startsWith("INIZIO"));
  assert.ok(cut.endsWith("FINE"));
  assert.match(cut, /centro omesso: 9010 caratteri/);
  assert.equal(keepEnds("breve", 1000), "breve");
});

test("EndsBuffer da' lo stesso risultato qualunque sia la divisione in pezzi", () => {
  const text = Array.from({ length: 4000 }, (_, index) => `riga ${index}`).join("\n");
  for (const size of [1, 7, 999, 50_000]) {
    const buffer = new EndsBuffer(2000);
    for (let index = 0; index < text.length; index += size) buffer.push(text.slice(index, index + size));
    assert.equal(buffer.truncated, true);
    assert.equal(buffer.text(), keepEnds(text, 2000));
  }
  const exact = new EndsBuffer(5);
  exact.push("abc"); exact.push("de");
  assert.equal(exact.truncated, false);
  assert.equal(exact.text(), "abcde");
});

test("keepEnds non spezza le coppie surrogate", () => {
  const text = String.fromCodePoint(0x1f680).repeat(3000);
  for (const limit of [999, 1000, 1001]) assert.ok(keepEnds(text, limit).isWellFormed());
});

test("paginateEnds mostra la fine e lascia recuperare tutto il testo", () => {
  const text = "primo" + "y".repeat(20_000) + "errore finale";
  const out = paginateEnds(text, "output bash");
  assert.match(out, /errore finale\n\[output bash lungo/);
  assert.ok(isPaginated(out));
  const id = /output_page id="(pg\d+)"/.exec(out)![1]!;
  assert.equal(pageStore.totalPages(id), 3);
  assert.match(pageStore.page(id, 1)!, /^primo/);
});

test("bash: git non chiede credenziali e l'errore in fondo a un output lungo resta visibile", async () => {
  const cwd = mkdtempSync(join(tmpdir(), "unattended-"));
  const ctx = { cwd, signal: new AbortController().signal, confirm: async () => true, env: { ...process.env, TALOS_SANDBOX: "off" } } as never;
  const result = await bashTool.handler({ command: "echo \"$GIT_TERMINAL_PROMPT\"; seq 1 6000; echo ultimo-errore" }, ctx);
  const text = typeof result === "string" ? result : result.output;
  assert.match(text, /^0\n1\n/);
  assert.match(text, /ultimo-errore/);
});
