import { test } from "node:test";
import assert from "node:assert/strict";
import { compressToolOutput, toolCompressOptions, NO_COMPRESS_TOOLS } from "../src/core/tool-compress.js";
import { effectiveToolName } from "../src/core/effort.js";

const opts = { enabled: true, minChars: 100, targetChars: 400 };

test("tool-compress: output corti passano intatti", () => {
  const s = "ok, fatto";
  assert.equal(compressToolOutput(s, "bash", opts), s);
});

test("tool-compress: denylist non comprime (recall, bash_output, gobidgroup_*)", () => {
  const big = "x".repeat(5000);
  for (const name of NO_COMPRESS_TOOLS) {
    assert.equal(compressToolOutput(big, name, opts), big);
  }
});

test("tool-compress: la denylist vale anche via tool_invoke", () => {
  const big = "x".repeat(5000);
  for (const name of ["read_file", "web_fetch", "recall"]) {
    const producer = effectiveToolName("tool_invoke", { name });
    assert.equal(compressToolOutput(big, producer, opts), big, `${name} via tool_invoke va compresso`);
  }
  const listed = compressToolOutput(big, effectiveToolName("tool_invoke", { name: "list_dir" }), opts);
  assert.ok(listed.length < big.length);
});

test("tool-compress: disabilitato passa intatto", () => {
  const big = "x".repeat(5000);
  assert.equal(compressToolOutput(big, "bash", { ...opts, enabled: false }), big);
});

test("tool-compress: JSON conserva tutte le righe, gli identificatori e il cursore", () => {
  const data = { tasks: Array.from({ length: 200 }, (_, i) => ({ id: i, name: `item-${i}`, note: "x".repeat(800) })), next_cursor: 200 };
  const pretty = JSON.stringify(data, null, 2);
  const out = compressToolOutput(pretty, "gobidgroup_status", opts);
  assert.deepEqual(JSON.parse(out), data);
  assert.deepEqual(JSON.parse(compressToolOutput(JSON.stringify(data), "bash", opts)), data);
});

test("tool-compress: testo lungo -> head/tail con elisione centrale", () => {
  const text = Array.from({ length: 500 }, (_, i) => `riga numero ${i} con un po' di testo`).join("\n");
  const out = compressToolOutput(text, "bash", opts);
  assert.match(out, /caratteri omessi nel mezzo/);
  assert.ok(out.length < text.length);
});

test("tool-compress: deduplica righe ripetute consecutive", () => {
  const text = ("stessa riga ripetuta\n".repeat(300)) + "fine";
  const out = compressToolOutput(text, "bash", opts);
  assert.match(out, /×\d+/);
  assert.ok(out.length < text.length);
});

test("tool-compress: toolCompressOptions legge env", () => {
  assert.equal(toolCompressOptions({ TALOS_TOOLOUT_COMPRESS: "off" } as NodeJS.ProcessEnv).enabled, false);
  assert.equal(toolCompressOptions({ TALOS_TOOLOUT_COMPRESS_MIN: "500" } as NodeJS.ProcessEnv).minChars, 500);
  assert.equal(toolCompressOptions({} as NodeJS.ProcessEnv).enabled, true);
});
