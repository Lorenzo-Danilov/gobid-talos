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
