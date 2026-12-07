import { normalizeMcpToolResult, textFromMcpToolResult } from "../src/mcp/protocol.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizeToolInput, describeReceivedKeys } from "../src/tools/normalize-input.js";
import { bashTool, toolInvokeTool } from "../src/tools/builtin.js";
import { ToolRegistry } from "../src/tools/registry.js";
import type { Tool, ToolContext } from "../src/core/types.js";

const BASH_SCHEMA = bashTool.schema;

function ctxWith(reg?: ToolRegistry): ToolContext {
  return {
    cwd: process.cwd(),
    signal: new AbortController().signal,
    confirm: async () => true,
    ...(reg ? { tools: reg } : {}),
  };
}

test("normalize: args stringa JSON viene srotolato per un tool che non ha `args` nello schema", () => {
  const out = normalizeToolInput({ args: '{"command": "echo ok"}' }, BASH_SCHEMA);
  assert.equal(out["command"], "echo ok");
  assert.equal(out["args"], undefined);
});

test("normalize: alias di wrapper (arguments/input/parameters/params/kwargs/tool_input)", () => {
  for (const key of ["arguments", "input", "parameters", "params", "kwargs", "tool_input"]) {
    const out = normalizeToolInput({ [key]: { command: "ls" } }, BASH_SCHEMA);
    assert.equal(out["command"], "ls", `wrapper ${key} non srotolato`);
  }
});

test("normalize: annidamento doppio", () => {
  const out = normalizeToolInput({ args: { args: '{"command":"pwd"}' } }, BASH_SCHEMA);
  assert.equal(out["command"], "pwd");
});

test("normalize: l'intero input come stringa JSON", () => {
  const out = normalizeToolInput('{"command":"whoami"}', BASH_SCHEMA);
  assert.equal(out["command"], "whoami");
});

test("normalize: NON tocca un tool che ha davvero `args` nello schema", () => {
  const schema = {
    type: "object",
    properties: { name: { type: "string" }, args: { type: "object" } },
    required: ["name"],
  };
  const out = normalizeToolInput({ name: "web_fetch", args: { url: "https://x" } }, schema);
  assert.deepEqual(out["args"], { url: "https://x" });
  assert.equal(out["name"], "web_fetch");
});

test("normalize: le chiavi esterne valide sopravvivono allo srotolamento", () => {
  const schema = {
    type: "object",
    properties: { path: { type: "string" }, limit: { type: "number" } },
    required: ["path"],
  };
  const out = normalizeToolInput({ path: "a.ts", args: '{"limit":10}' }, schema);
  assert.equal(out["path"], "a.ts");
  assert.equal(out["limit"], 10);
});

test("normalize: property dichiarata object/array che arriva come stringa JSON", () => {
  const schema = {
    type: "object",
    properties: { castles: { type: "array" }, meta: { type: "object" }, note: { type: "string" } },
  };
  const out = normalizeToolInput(
    { castles: '[{"goal":"a"}]', meta: '{"k":1}', note: '{"non":"toccare"}' },
    schema,
  );
  assert.deepEqual(out["castles"], [{ goal: "a" }]);
  assert.deepEqual(out["meta"], { k: 1 });
  assert.equal(out["note"], '{"non":"toccare"}');
});

test("normalize: numeri e booleani stringati sulle property tipate", () => {
  const schema = {
    type: "object",
    properties: { page: { type: "number" }, append: { type: "boolean" } },
  };
  const out = normalizeToolInput({ page: "3", append: "true" }, schema);
  assert.equal(out["page"], 3);
  assert.equal(out["append"], true);
});

test("normalize: input non valido non lancia mai", () => {
  assert.deepEqual(normalizeToolInput(null, BASH_SCHEMA), {});
  assert.deepEqual(normalizeToolInput("non-json", BASH_SCHEMA), {});
  assert.deepEqual(normalizeToolInput(42, BASH_SCHEMA), {});
});

test("describeReceivedKeys: elenca cosa e' arrivato davvero", () => {
  assert.equal(describeReceivedKeys({ args: "x", name: "y" }), "args, name");
  assert.equal(describeReceivedKeys({}), "nessuna");
});

test("bash: senza command l'errore mostra chiavi ricevute e formato atteso", async () => {
  const out = await bashTool.handler({ foo: 1 }, ctxWith());
  assert.match(errorText(out), /command/);
  assert.match(errorText(out), /foo/);
});

test("tool_invoke: args come stringa JSON esegue davvero il tool", async () => {
  const reg = new ToolRegistry();
  const fake: Tool = {
    name: "web_fetch",
    description: "Scarica una pagina web",
    schema: { type: "object", properties: { url: { type: "string" } }, required: ["url"] },
    handler: async (input) => `fetched ${String(input["url"])}`,
  };
  reg.register(fake, true);
  const out = await toolInvokeTool.handler({ name: "web_fetch", args: '{"url":"https://x"}' }, ctxWith(reg));
  assert.equal(typeof out === "string" ? out : out.output, "fetched https://x");
});

test("tool_invoke: argomenti piatti accanto a name", async () => {
  const reg = new ToolRegistry();
  reg.register({
    name: "read_file",
    description: "Legge un file",
    schema: { type: "object", properties: { path: { type: "string" } }, required: ["path"] },
    handler: async (input) => `read ${String(input["path"])}`,
  }, true);
  const out = await toolInvokeTool.handler({ name: "read_file", path: "a.ts" }, ctxWith(reg));
  assert.equal(typeof out === "string" ? out : out.output, "read a.ts");
});

test("tool_invoke: args stringa non parsabile da errore diagnostico, non silenzioso", async () => {
  const reg = new ToolRegistry();
  reg.register({
    name: "read_file",
    description: "Legge un file",
    schema: { type: "object", properties: { path: { type: "string" } }, required: ["path"] },
    handler: async () => "mai",
  }, true);
  const out = await toolInvokeTool.handler({ name: "read_file", args: "path=a.ts" }, ctxWith(reg));
  assert.equal(typeof out !== "string" && out.isError, true);
  assert.match(typeof out === "string" ? out : out.output!, /args/);
  assert.match(typeof out === "string" ? out : out.output!, /JSON|oggetto/i);
});
function errorText(value: unknown): string {
  const result = normalizeMcpToolResult(value);
  assert.equal(result.isError, true);
  return textFromMcpToolResult(result);
}
