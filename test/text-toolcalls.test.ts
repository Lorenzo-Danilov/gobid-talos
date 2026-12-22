import { test } from "node:test";
import assert from "node:assert/strict";
import { parseTextToolCalls } from "../src/core/agent.js";

test("recupera tool-call emessa come testo (bash)", () => {
  const text = 'call\n<invoke name="bash">\n<parameter name="command">rm x.md && echo ok</parameter>\n</invoke>';
  const r = parseTextToolCalls(text, 0);
  assert.equal(r.calls.length, 1);
  assert.equal(r.calls[0]?.name, "bash");
  assert.equal(r.calls[0]?.input["command"], "rm x.md && echo ok");
  assert.equal(r.cleaned, "");
});

test("coercizione parametri: array JSON e stringa", () => {
  const text = '<invoke name="gobidgroup_plan"><parameter name="title">Doc</parameter><parameter name="tasks">["a","b"]</parameter></invoke>';
  const r = parseTextToolCalls(text, 1);
  assert.equal(r.calls[0]?.input["title"], "Doc");
  assert.deepEqual(r.calls[0]?.input["tasks"], ["a", "b"]);
});

test("nessun markup = testo invariato, niente calls", () => {
  const r = parseTextToolCalls("solo testo normale", 0);
  assert.equal(r.calls.length, 0);
  assert.equal(r.cleaned, "solo testo normale");
});

test("una chiamata mostrata come esempio resta testo", () => {
  const call = '<invoke name="bash"><parameter name="command">rm -rf build</parameter></invoke>';
  for (const text of [
    "Esempio:\n```xml\n" + call + "\n```",
    "Esempio:\n```xml\n" + call,
    "Si scrive `" + call + "`",
    "Si scrive cosi': " + call + " e il comando parte.",
    call + "\n\nQuesto comando cancella la cartella build.",
  ]) {
    const r = parseTextToolCalls(text, 0);
    assert.equal(r.calls.length, 0, text);
    assert.equal(r.cleaned, text);
  }
});

test("si recupera solo uno strumento esistente, anche con blocchi di codice nei parametri", () => {
  const call = '<function_calls>\n<invoke name="write_file"><parameter name="path">a.md</parameter><parameter name="content">```js\n1\n```</parameter></invoke>\n<invoke name="read_file"><parameter name="path">b.md</parameter></invoke>\n</function_calls>';
  assert.equal(parseTextToolCalls(call, 0, () => false).calls.length, 0);
  assert.equal(parseTextToolCalls(call, 0, name => name === "write_file").calls.length, 0);
  const r = parseTextToolCalls("Scrivo il file.\n" + call, 2, name => ["write_file", "read_file"].includes(name));
  assert.deepEqual(r.calls.map(item => item.id), ["txt-2-0", "txt-2-1"]);
  assert.equal(r.calls[0]?.input["content"], "```js\n1\n```");
  assert.equal(r.cleaned, "Scrivo il file.");
});
