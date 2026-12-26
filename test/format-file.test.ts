import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { permissionDecision } from "../src/core/permission-rules.js";
import { RewindStore } from "../src/core/rewind.js";
import { invokeToolCall } from "../src/core/tool-executor.js";
import type { ToolContext } from "../src/core/types.js";
import { applyPatchTool } from "../src/tools/apply-patch.js";
import { builtinTools } from "../src/tools/builtin.js";
import { formatterFor } from "../src/tools/format-file.js";
import { ToolRegistry } from "../src/tools/registry.js";

const posix = { skip: process.platform === "win32" };
let chats = 0;

function setup(t: TestContext, script: string, extra: Partial<ToolContext> = {}) {
  const cwd = mkdtempSync(join(tmpdir(), "format-file-")), conf = join(cwd, "conf"), program = join(cwd, "ordina"), file = join(cwd, "a.ts");
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  mkdirSync(conf); writeFileSync(program, "#!/bin/sh\n" + script + "\n"); chmodSync(program, 0o755);
  writeFileSync(join(conf, "config.json"), JSON.stringify({ formatters: { "ts,*.tsx": program } }));
  const tools = new ToolRegistry(), asked: string[] = [];
  for (const tool of [...builtinTools.filter(tool => ["write_file", "edit_file", "read_file", "bash"].includes(tool.name)), applyPatchTool]) tools.register(tool);
  const ctx = { cwd, env: { PATH: process.env["PATH"], HOME: cwd, TALOS_CONFIG_DIR: conf }, tools, sessionId: "formato-" + chats++, signal: new AbortController().signal,
    confirm: async (kind: string, detail: string) => { asked.push(kind + " " + detail); return true; }, ...extra } as ToolContext;
  const call = (name: string, input: Record<string, unknown>) => invokeToolCall({ type: "tool_call", id: "c", name, input }, ctx);
  return { cwd, file, program, asked, ctx, call, text: () => readFileSync(file, "utf8") };
}
const upper = 'tr a-z A-Z < "$1" > "$1.tmp" && mv "$1.tmp" "$1"';

test("a formatter runs after writes and edits and the result shows the final file", posix, async t => {
  const h = setup(t, upper);
  const written = await h.call("write_file", { path: "a.ts", content: "uno\ndue\n" });
  assert.equal(h.text(), "UNO\nDUE\n"); assert.match(written.output, /formattato con ordina.*rileggilo/);
  assert.ok(h.asked.some(item => item.startsWith("bash ") && item.includes("ordina") && item.includes("a.ts")));
  const edited = await h.call("edit_file", { path: "a.ts", old_string: "DUE", new_string: "tre" });
  assert.equal(h.text(), "UNO\nTRE\n"); assert.match(edited.output, /\+TRE/); assert.doesNotMatch(edited.output, /\+tre/);
  await h.call("write_file", { path: "note.txt", content: "piano" });
  assert.equal(readFileSync(join(h.cwd, "note.txt"), "utf8"), "piano");
});

test("going back sees the formatted file as Talos' own change", posix, async t => {
  const h = setup(t, upper), store = new RewindStore(h.cwd, join(h.cwd, ".chat"), "prova");
  writeFileSync(h.file, "prima\n"); store.begin(null, "x"); store.before("a.ts");
  await h.call("edit_file", { path: "a.ts", old_string: "prima", new_string: "dopo" }); store.after("a.ts");
  assert.equal(h.text(), "DOPO\n"); store.restore(store.list()[0]!.id); assert.equal(h.text(), "prima\n");
});

test("a patch with two parts on the same file is formatted only at the end", posix, async t => {
  const h = setup(t, upper + '; echo x >> "$(dirname "$1")/volte"');
  writeFileSync(h.file, "uno\ndue\ntre\n");
  const patch = "*** Begin Patch\n*** Update File: a.ts\n@@\n-uno\n+primo\n due\n*** Update File: a.ts\n@@\n due\n-tre\n+terzo\n*** End Patch";
  const result = await h.call("apply_patch", { input: patch });
  assert.equal(result.isError, false, result.output); assert.equal(h.text(), "PRIMO\nDUE\nTERZO\n");
  assert.equal(readFileSync(join(h.cwd, "volte"), "utf8"), "x\n");
});

test("a refusal keeps the written file and is not asked again in the same chat", posix, async t => {
  let asked = 0;
  const h = setup(t, upper, { confirm: async kind => kind !== "bash" || (asked++, false) });
  assert.match((await h.call("write_file", { path: "a.ts", content: "uno" })).output, /non formattato: azione rifiutata/);
  assert.doesNotMatch((await h.call("write_file", { path: "a.ts", content: "due" })).output, /format/);
  assert.equal(h.text(), "due"); assert.equal(asked, 1);
  const denied = setup(t, upper, { permissionDecision: call => call.name === "bash" ? "deny" : "none" });
  assert.match((await denied.call("write_file", { path: "a.ts", content: "uno" })).output, /negata da una regola/); assert.equal(denied.text(), "uno");
});

test("a broken formatter never fails or empties the change", posix, async t => {
  const failing = setup(t, 'echo "riga 3: parentesi" >&2; exit 2');
  const result = await failing.call("write_file", { path: "a.ts", content: "uno" });
  assert.equal(result.isError, false); assert.match(result.output, /non ha finito: riga 3: parentesi/); assert.equal(failing.text(), "uno");
  for (const script of [': > "$1"', 'rm "$1"']) {
    const h = setup(t, script);
    assert.match((await h.call("write_file", { path: "a.ts", content: "uno" })).output, /rimesso il contenuto/); assert.equal(h.text(), "uno");
  }
});

test("only the user settings choose the formatter", t => {
  const h = setup(t, "true"), project = join(h.cwd, ".talos");
  mkdirSync(project); writeFileSync(join(project, "config.json"), JSON.stringify({ formatters: { py: "programma-del-progetto" } }));
  const env = h.ctx.env!, save = (formatters: unknown) => writeFileSync(join(h.cwd, "conf", "config.json"), JSON.stringify({ formatters }));
  assert.equal(formatterFor("x.py", env), undefined); assert.deepEqual(formatterFor("x.TSX", env), [h.program]);
  save({ py: ["ruff", "format", "{file}"], makefile: "mkfmt -w" });
  assert.deepEqual(formatterFor("x.py", env), ["ruff", "format", "{file}"]); assert.deepEqual(formatterFor("/a/Makefile", env), ["mkfmt", "-w"]);
  for (const wrong of [{ py: 3 }, { py: [] }, { py: "" }, ["py"], "py"]) { save(wrong); assert.equal(formatterFor("x.py", env), undefined); }
  save({ py: "ruff format" });
  assert.deepEqual(formatterFor("x.py", env), ["ruff", "format"]);
  for (const off of ["TALOS_NO_GLOBAL_CONFIG", "TALOS_SAFE_MODE"]) assert.equal(formatterFor("x.py", { ...env, [off]: "1" }), undefined, off);
});

test("an ordinary permission rule recognises the formatter command", posix, async t => {
  for (const [kind, expected] of [["allow", "UNO"], ["deny", "uno"]] as const) {
    const h = setup(t, upper), rules = { allow: [], ask: [], deny: [], [kind]: [`Bash(${h.program} *)`] };
    const ctx = Object.assign(h.ctx, { permissionDecision: (call: Parameters<typeof permissionDecision>[1]) => permissionDecision(rules, call, h.cwd, h.ctx.env!) });
    await invokeToolCall({ type: "tool_call", id: "c", name: "write_file", input: { path: "a.ts", content: "uno" } }, ctx);
    assert.equal(h.text(), expected, kind); assert.ok(!h.asked.some(item => item.startsWith("bash ")), kind);
  }
});
