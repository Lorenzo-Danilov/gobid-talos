import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createToolRegistry } from "../src/core/bootstrap.js";
import { createToolExecutor } from "../src/core/tool-executor.js";
import type { ToolContext } from "../src/core/types.js";
import { closestText, findEditMatch, type EditVia } from "../src/tools/edit-match.js";

function edited(cur: string, old: string, next: string, via: EditVia, all = false): string {
  const match = findEditMatch(cur, old, next, all);
  if (typeof match === "string") return assert.fail(match);
  assert.equal(match.via, via);
  return match.result;
}

function editor(name: string, content: string) {
  const cwd = mkdtempSync(join(tmpdir(), "talos-edit-")), path = join(cwd, name);
  writeFileSync(path, content);
  const env = { ...process.env, TALOS_CONFIG_DIR: join(cwd, "config"), TALOS_SANDBOX: "0" };
  const ctx = { cwd, env, sessionId: cwd, signal: new AbortController().signal, tools: createToolRegistry(env), confirm: async () => true } as unknown as ToolContext;
  const execute = createToolExecutor(ctx, {});
  return { read: () => readFileSync(path, "utf8"), edit: (input: Record<string, unknown>) => execute({ type: "tool_call", id: "e1", name: "edit_file", input: { path: name, ...input } }) };
}

test("a multi-line edit keeps Windows line endings on every line", () => {
  assert.equal(edited("a\r\nb\r\nc\r\n", "a\nb", "X\nY", "eol"), "X\r\nY\r\nc\r\n");
  assert.equal(edited("a\r\nb\r\nc\r\n", "b", "X\nY", "exact"), "a\r\nX\r\nY\r\nc\r\n");
  assert.equal(edited("a\r\nb\r\nc\r\n", "\nb\n", "\nX\n", "eol"), "a\r\nX\r\nc\r\n");
});

test("typographic quotes and repeated spaces are found, and untouched lines keep them", () => {
  assert.equal(edited("say(“ciao”);\nstop();\n", 'say("ciao");\nstop();', 'say("ciao");\ngo();', "punctuation"), "say(“ciao”);\ngo();\n");
  assert.equal(edited("const a   =  1;\nconst b = 2;\n", "const a = 1;\nconst b = 2;", "const a = 1;\nconst b = 3;", "spacing"), "const a   =  1;\nconst b = 3;\n");
});

test("the new text takes the indentation of the file", () => {
  assert.equal(edited("class A {\n    run() {\n        go();\n    }\n}\n", "run() {\n    go();\n}", "run() {\n    if (ok) {\n        go();\n    }\n}", "indentation"),
    "class A {\n    run() {\n        if (ok) {\n            go();\n        }\n    }\n}\n");
  assert.equal(edited("def f():\n\tif x:\n\t\tgo()\n", "    if x:\n        go()", "    if x:\n        for y in x:\n            go(y)", "indentation"), "def f():\n\tif x:\n\t\tfor y in x:\n\t\t\tgo(y)\n");
  assert.equal(edited("a:\n  b:\n    c: 1\n", "a:\n    b:\n        c: 1", "a:\n    b:\n        c: 1\n        d: 2", "indentation"), "a:\n  b:\n    c: 1\n    d: 2\n");
  assert.equal(edited("x\n  uno();\n  due();\n", "      uno();\n      due();", "      uno();\n      tre();", "indentation"), "x\n  uno();\n  tre();\n");
});

test("an indentation that cannot be translated is refused instead of guessed", () => {
  assert.match(String(findEditMatch("def f():\n    if x:\n        go()\n", "def f():\nif x:\ngo()", "def f():\nif x:\nstop()")), /non trovata/);
  assert.match(String(findEditMatch("function a() {\n    }\n", "\t}\n", "\t};\n")), /non trovata/);
});

test("blank lines around the text and one level of extra escaping are ignored", () => {
  assert.equal(edited("uno\ndue", "\n\ndue\n", "\n\ntre\n", "edges"), "uno\ntre");
  assert.equal(edited('print("a\\nb")\n', 'print(\\"a\\\\nb\\")', 'print(\\"c\\\\nd\\")', "escapes"), 'print("c\\nd")\n');
  assert.equal(edited('say("hi")\n', 'say(\\"hi\\")', 'say("a\\nb")', "escapes"), 'say("a\\nb")\n');
  assert.match(String(findEditMatch('say("hi")\n', 'dire("a\\nb")', "x")), /non trovata/);
});

test("repeated text needs context or replace_all, also when the match is tolerant", () => {
  assert.match(String(findEditMatch("a b\na b\n", "a b", "c")), /presente 2 volte, deve essere unica: .*replace_all/);
  assert.match(String(findEditMatch("foo( 1)\n\tfoo( 1)\n", "foo(  1)", "c")), /presente 2 volte \(ignorando gli spazi ripetuti\)/);
  assert.equal(edited("a b\na b\n", "a b", "$& c", "exact", true), "$& c\n$& c\n");
  assert.equal(edited("  foo();\n    foo();\n", "\tfoo();\n", "\tbar();\n", "indentation", true), "  bar();\n    bar();\n");
});

test("random tolerant edits change only the requested line", () => {
  let seed = 7;
  const random = (max: number): number => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % max; };
  for (let round = 0; round < 1500; round += 1) {
    const unit = ["  ", "    ", "\t"][random(3)]!, eol = random(2) ? "\r\n" : "\n";
    const depths = Array.from({ length: 6 + random(8) }, (_, index) => index === 0 ? 0 : random(4));
    const lines = depths.map((depth, index) => unit.repeat(depth) + `voce_${index}("valore ${random(1000)}",${random(2) ? "  " : " "}${index});` + (random(4) ? "" : "  "));
    const cur = lines.join(eol) + (random(2) ? eol : ""), start = random(lines.length - 2), size = 2 + random(Math.min(4, lines.length - start - 1));
    const target = start + random(size), base = Math.min(...depths.slice(start, start + size)), change = random(4);
    const asked = lines.slice(start, start + size).map((line, index) => {
      const depth = depths[start + index]!, body = line.trim();
      if (change === 0) return unit.repeat(depth) + body;
      if (change === 1) return unit.repeat(depth) + body.replace(/ +/g, " ");
      return (change === 2 ? unit : "   ").repeat(depth - base) + body;
    });
    const written = asked.map((line, index) => start + index === target ? line.replace("voce_", "nuova_") : line);
    const match = findEditMatch(cur, asked.join("\n"), written.join("\n"));
    if (typeof match === "string") assert.fail(JSON.stringify({ round, cur, asked, match }));
    const got = match.result.split(eol), wanted = cur.split(eol);
    assert.equal(got.length, wanted.length);
    for (const [index, line] of got.entries()) {
      if (index !== target) assert.equal(line, wanted[index]);
      else assert.equal(line.trimEnd().replace(/ +/g, " "), wanted[index]!.replace("voce_", "nuova_").trimEnd().replace(/ +/g, " "));
    }
  }
});

test("edit_file replaces every occurrence, for one edit or for all", async () => {
  const file = editor("a.ts", "let x = 1;\nuse(x);\nlog(y); log(y);\n");
  const one = await file.edit({ edits: [{ old_string: "y", new_string: "z", replace_all: true }, { old_string: "let x", new_string: "const x" }] });
  assert.notEqual(one.isError, true); assert.match(one.output, /\(2 occorrenze sostituite\)/);
  assert.equal(file.read(), "const x = 1;\nuse(x);\nlog(z); log(z);\n");
  const refused = await file.edit({ old_string: "x", new_string: "w" });
  assert.equal(refused.isError, true); assert.match(refused.output, /replace_all/);
  await file.edit({ old_string: "log", new_string: "print", replace_all: "true" });
  assert.equal(file.read(), "const x = 1;\nuse(x);\nprint(z); print(z);\n");
});

test("a failed edit shows the closest text and never the content of a secret file", async () => {
  const file = editor("b.ts", "function total(items) {\n  return items.reduce(sum, 0);\n}\n");
  const failed = await file.edit({ old_string: "function total(list) {\n  return list.reduce(sum, 0);", new_string: "x" });
  assert.equal(failed.isError, true);
  assert.match(failed.output, /alle righe 1-2:\nfunction total\(items\) \{\n {2}return items\.reduce\(sum, 0\);/);
  assert.equal(closestText("alfa beta\n", "tutt'altro contenuto qui"), undefined);
  const secret = editor(".env", "API_TOKEN=valore-segreto-lungo\nALTRO=1\n");
  const hidden = await secret.edit({ old_string: "API_TOKEN=sbagliato\nALTRO=1", new_string: "x" });
  assert.equal(hidden.isError, true); assert.doesNotMatch(hidden.output, /valore-segreto/);
});
