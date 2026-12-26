import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runTurn } from "../src/core/agent.js";
import { createToolRegistry } from "../src/core/bootstrap.js";
import { buildConfig } from "../src/core/config.js";
import { RewindStore } from "../src/core/rewind.js";
import { Session } from "../src/core/session.js";
import { createToolExecutor, type ToolExecutionHooks } from "../src/core/tool-executor.js";
import type { AgentEvent, ModelTurn, Provider, ToolCallPart, ToolContext } from "../src/core/types.js";
import { usesPatchTool } from "../src/tools/apply-patch.js";
import { findEditMatch } from "../src/tools/edit-match.js";
import { parsePatch } from "../src/tools/patch-format.js";
import { planChunks } from "../src/tools/patch-plan.js";
import { protocolCatalog } from "../src/tools/protocol-catalog.js";
import { BottomInput } from "../src/tui/bottom-input.js";
import type { TuiTheme } from "../src/tui/branding.js";
import { makeSink } from "../src/tui/repl.js";
import { plainText } from "../src/tui/terminal-text.js";
import { toolArg, toolLabel } from "../src/tui/tool-presentation.js";

const patch = (...lines: string[]): string => ["*** Begin Patch", ...lines, "*** End Patch"].join("\n");

function planned(cur: string, ...lines: string[]): string {
  const [operation] = parsePatch(patch("*** Update File: a", ...lines));
  if (operation?.kind !== "update") return assert.fail("update");
  const { result, edits } = planChunks(cur, operation.chunks);
  let current = cur;
  for (const { old_string, new_string } of cur ? edits : []) {
    const match = findEditMatch(current, old_string, new_string);
    if (typeof match === "string") return assert.fail(match);
    current = match.result;
  }
  if (cur) assert.equal(current, result);
  return result;
}

function workspace(files: Record<string, string>, extra: Partial<ToolContext> = {}) {
  const cwd = mkdtempSync(join(tmpdir(), "talos-patch-")), env = { ...process.env, TALOS_CONFIG_DIR: join(cwd, ".config"), TALOS_SANDBOX: "0" };
  for (const [name, content] of Object.entries(files)) { mkdirSync(join(cwd, name, ".."), { recursive: true }); writeFileSync(join(cwd, name), content); }
  const calls: ToolCallPart[] = [], asked: string[] = [], hooks: ToolExecutionHooks = { onCall: call => { calls.push(call); } };
  const ctx = { cwd, env, sessionId: cwd, signal: new AbortController().signal, tools: createToolRegistry(env),
    confirm: async (action: string, detail: string) => { asked.push(`${action} ${detail}`); return true; }, ...extra } as unknown as ToolContext;
  const execute = createToolExecutor(ctx, hooks);
  return { cwd, calls, asked, read: (name: string) => readFileSync(join(cwd, name), "utf8"), has: (name: string) => existsSync(join(cwd, name)),
    apply: (...lines: string[]) => execute({ type: "tool_call", id: "p1", name: "apply_patch", input: { input: patch(...lines) } }) };
}

test("the Codex format is read, also inside a heredoc, and a cut patch is refused", () => {
  const text = patch("*** Add File: n.txt", "+uno", "+", "+due", "*** Delete File: v.txt", "*** Update File: a.py", "*** Move to: b.py", "@@ class A", "@@   def f():", " x", "-y", "+z", "*** End of File");
  const read = parsePatch(text);
  assert.deepEqual(read, [{ kind: "add", path: "n.txt", content: "uno\n\ndue\n" }, { kind: "delete", path: "v.txt" },
    { kind: "update", path: "a.py", moveTo: "b.py", chunks: [{ contexts: ["class A", "  def f():"], atEnd: true, lines: [{ mark: " ", text: "x" }, { mark: "-", text: "y" }, { mark: "+", text: "z" }] }] }]);
  assert.deepEqual(parsePatch(`<<'EOF'\n${text}\nEOF`), read);
  assert.deepEqual(parsePatch(text.replace(/\n/g, "\r\n")), read);
  assert.throws(() => parsePatch(text.replace("\n*** End Patch", "")), /manca \*\*\* End Patch/);
  assert.throws(() => parsePatch(patch("*** Update File: a", "@@", "senza segno")), /riga 4/);
  assert.throws(() => parsePatch(patch("*** Add File: a", "senza segno")), /riga 3/);
});

test("sections change the right lines and keep everything else", () => {
  assert.equal(planned("uno\ndue\ntre\n", "@@", " uno", "-due", "+DUE", " tre"), "uno\nDUE\ntre\n");
  assert.equal(planned("a\nx\nb\nx\nc\n", "@@ b", "-x", "+y"), "a\nx\nb\ny\nc\n");
  assert.equal(planned("def f(a, b):\n  x\ndef g(a):\n  x\n", "@@ def g", "-  x", "+  y"), "def f(a, b):\n  x\ndef g(a):\n  y\n");
  assert.equal(planned("x\na\nx\n", "@@", "-x", "+y", "*** End of File"), "x\na\ny\n");
  assert.equal(planned("uno\r\ndue\r\n", "@@", " uno", "+meta", " due"), "uno\r\nmeta\r\ndue\r\n");
  assert.equal(planned("uno\ndue", "@@", " due", "+tre"), "uno\ndue\ntre");
  assert.equal(planned("uno\ndue", "@@", "+tre"), "uno\ndue\ntre");
  assert.equal(planned("", "@@", "+tre"), "tre\n");
  assert.equal(planned("uno\ndue\ntre\n", "@@", "-uno", "@@", "-tre"), "due\n");
  assert.equal(planned("a\nb\nc\nd\n", "@@", "-c", "+C", "@@", "-a", "+A"), "A\nb\nC\nd\n");
  assert.equal(planned("class A {\n    run() {\n        go();\n    }\n}\n", "@@", " run() {", "-    go();", "+    if (ok) {", "+        go();", "+    }", " }"), "class A {\n    run() {\n        if (ok) {\n            go();\n        }\n    }\n}\n");
  assert.equal(planned("say(“ciao”);  \nstop();\n", "@@", ' say("ciao");', "-stop();", "+go();"), "say(“ciao”);  \ngo();\n");
});

test("an ambiguous or misplaced section is refused instead of guessed", () => {
  assert.throws(() => planned("x\na\nx\n", "@@", "-x", "+y"), /presente in 2 punti \(righe 1, 3\)/);
  assert.throws(() => planned("x\n", "@@ x", "+y"), /senza dire dove/);
  assert.throws(() => planned("x\n", "@@ manca", "-x", "+y"), /@@ non trovata/);
  assert.throws(() => planned("x\ny\n", "@@", "-x", "+a", "@@", "-x", "+b"), /righe gia' cambiate/);
});

test("random patches give the same file as the change they describe", () => {
  let seed = 11;
  const random = (max: number): number => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor(seed / 65536) % max; };
  for (let round = 0; round < 800; round += 1) {
    const eol = random(2) ? "\r\n" : "\n", size = 12 + random(20), last = random(2) ? eol : "";
    const before = Array.from({ length: size }, (_, index) => `${"  ".repeat(random(3))}riga ${index}${random(6) ? "" : "  "}`), after: string[] = [], lines: string[] = [];
    for (let at = 0; at < size;) {
      if (at + 5 >= size || random(3)) { after.push(before[at]!); at += 1; continue; }
      const [first, second, third, fourth] = before.slice(at, at + 4) as [string, string, string, string], added = Array.from({ length: random(3) }, () => `nuova ${random(9999)}`);
      lines.push("@@", " " + first, "-" + second, ...added.map(line => "+" + line), " " + third, ...(random(2) ? ["-" + fourth] : [" " + fourth]));
      after.push(first, ...added, third, ...(lines.at(-1)!.startsWith("-") ? [] : [fourth]));
      at += 4;
    }
    if (lines.length) assert.equal(planned(before.join(eol) + last, ...lines), after.join(eol) + last);
  }
});

test("a patch adds, changes, moves and deletes files through the usual file tools", async () => {
  const { apply, read, has, cwd, calls, asked } = workspace({ "src/a.ts": "uno\ndue\n", "vecchio.sh": "echo 1\n", "via.txt": "x\n" });
  if (process.platform !== "win32") chmodSync(join(cwd, "vecchio.sh"), 0o755);
  const result = await apply("*** Add File: nuova/b.ts", "+ciao", "*** Update File: src/a.ts", "@@", "-due", "+DUE", "*** Update File: vecchio.sh", "*** Move to: bin/nuovo.sh", "@@", "-echo 1", "+echo 2", "*** Delete File: via.txt");
  assert.notEqual(result.isError, true, result.output);
  assert.equal(read("nuova/b.ts"), "ciao\n"); assert.equal(read("src/a.ts"), "uno\nDUE\n"); assert.equal(read("bin/nuovo.sh"), "echo 2\n");
  assert.equal(has("vecchio.sh"), false); assert.equal(has("via.txt"), false);
  if (process.platform !== "win32") assert.equal(statSync(join(cwd, "bin/nuovo.sh")).mode & 0o777, 0o755);
  assert.deepEqual(calls.map(call => call.name), ["apply_patch", "write_file", "edit_file", "write_file", "write_file", "write_file"]);
  assert.deepEqual(asked, ["write_file nuova/b.ts", "edit_file src/a.ts", "write_file bin/nuovo.sh", "write_file elimina vecchio.sh", "write_file elimina via.txt"]);
  assert.match(result.output, /modificato: src\/a\.ts\n@@/); assert.match(result.output, /eliminato: via\.txt/);
});

test("if one part does not match, no file is touched and every reason is listed", async () => {
  const { apply, read, has, calls } = workspace({ "a.txt": "function total(items) {\n  return 1;\n}\n", "b.txt": "x\n" });
  const result = await apply("*** Update File: b.txt", "@@", "-x", "+y", "*** Update File: a.txt", "@@", "-function total(list) {", "+z", "*** Add File: b.txt", "+w", "*** Delete File: c.txt", "*** Add File: d.txt", "+d");
  assert.equal(result.isError, true); assert.equal(calls.length, 1);
  assert.match(result.output, /nessun file modificato/); assert.match(result.output, /a\.txt: .*alle righe 1-1:\nfunction total\(items\) \{/);
  assert.match(result.output, /b\.txt: esiste gia'/); assert.match(result.output, /c\.txt: il file non esiste/);
  assert.equal(read("b.txt"), "x\n"); assert.equal(has("d.txt"), false);
});

test("permissions, secrets and refusals are those of the single files", async () => {
  const secret = workspace({ ".env": "TOKEN=valore-segretissimo\n" });
  const hidden = await secret.apply("*** Update File: .env", "@@", "-TOKEN=altro", "+TOKEN=x");
  assert.equal(hidden.isError, true); assert.match(hidden.output, /file protetto/); assert.doesNotMatch(hidden.output, /segretissimo/); assert.equal(secret.calls.length, 1);
  const banned = workspace({ "a.txt": "x\n" }, { permissionDecision: call => call.name === "edit_file" && call.input["path"] === "a.txt" ? "deny" : "none" });
  const denied = await banned.apply("*** Update File: a.txt", "@@", "-x", "+y");
  assert.equal(denied.isError, true); assert.match(denied.output, /negata da una regola/); assert.equal(banned.read("a.txt"), "x\n");
  const refused = workspace({ "a.txt": "x\n", "b.txt": "x\n", "c.txt": "x\n" }, { confirm: async (_action: string, detail: string) => detail !== "b.txt" });
  const partial = await refused.apply(...["a", "b", "c"].flatMap(name => [`*** Update File: ${name}.txt`, "@@", "-x", "+y"]));
  assert.equal(partial.isError, true); assert.match(partial.output, /Gia' applicati: a\.txt\. Non applicati: b\.txt, c\.txt\./);
  assert.deepEqual(["a", "b", "c"].map(name => refused.read(`${name}.txt`)), ["y\n", "x\n", "x\n"]);
  const outside = await workspace({}, { fsRoots: [] }).apply("*** Add File: ../fuori.txt", "+x");
  assert.equal(outside.isError, true);
});

test("GPT models from 5 on receive apply_patch, the others keep edit_file", async () => {
  for (const model of ["openai/gpt-5.1", "chatgpt/gpt-6-luna", "openrouter/openai/gpt-5", "openai/codex-mini-latest", "azure/gpt-5-mini"]) assert.equal(usesPatchTool(model, {}), true, model);
  for (const model of ["openai/gpt-4.1", "openrouter/openai/gpt-oss-120b", "anthropic/claude-opus-5", "google/gemini-3-pro", "deepseek/deepseek-chat"]) assert.equal(usesPatchTool(model, {}), false, model);
  assert.equal(usesPatchTool("openai/gpt-5", { TALOS_APPLY_PATCH: "0" }), false); assert.equal(usesPatchTool("local/altro", { TALOS_APPLY_PATCH: "1" }), true);
  for (const [model, offered] of [["openai/gpt-5.1", true], ["anthropic/claude-opus-5", false]] as const) for (const profile of ["compact", "standard"]) {
    const cwd = mkdtempSync(join(tmpdir(), "talos-patch-turn-")), env = { TALOS_NO_GLOBAL_CONFIG: "1", TALOS_CONFIG_DIR: join(cwd, ".config"), TALOS_SANDBOX: "0", TALOS_TOOL_PROFILE: profile } as NodeJS.ProcessEnv;
    writeFileSync(join(cwd, "a.txt"), "x\n"); writeFileSync(join(cwd, "via.txt"), "resta\n");
    const registry = createToolRegistry(env); assert.equal(registry.compact, profile === "compact"); assert.equal(protocolCatalog(registry).tools.has("apply_patch"), false);
    const config = { ...buildConfig({ cwd, env }), model }, events: AgentEvent[] = [], seen: string[][] = [];
    const provider: Provider = { id: model.split("/")[0]!, models: [], async complete(req): Promise<ModelTurn> {
      seen.push(req.tools.map(tool => tool.name));
      return seen.length > 1 || !offered ? { text: "fatto", toolCalls: [], stopReason: "end" }
        : { text: "", stopReason: "tool_use", toolCalls: [{ type: "tool_call", id: "c1", name: "apply_patch", input: { input: patch("*** Update File: a.txt", "@@", "-x", "+y", "*** Delete File: via.txt", "*** Add File: nuovo.txt", "+n") } }] };
    } };
    await runTurn({ provider, tools: registry, session: Session.create(config.sessionDir, "p"), config, env, confirm: async () => true }, "cambia", event => { events.push(event); }, new AbortController().signal);
    assert.equal(seen[0]!.includes("apply_patch"), offered);
    if (!offered) continue;
    assert.equal(readFileSync(join(cwd, "a.txt"), "utf8"), "y\n"); assert.equal(existsSync(join(cwd, "via.txt")), false);
    assert.ok(events.some(event => event.type === "tool_call" && event.call.name === "edit_file" && event.parentId === "c1"));
    const rewind = new RewindStore(cwd, config.sessionDir, "p"); rewind.restore(rewind.list()[0]!.id);
    assert.equal(readFileSync(join(cwd, "a.txt"), "utf8"), "x\n"); assert.equal(readFileSync(join(cwd, "via.txt"), "utf8"), "resta\n"); assert.equal(existsSync(join(cwd, "nuovo.txt")), false);
  }
});

test("the chat names the files of a patch", () => {
  const call: ToolCallPart = { type: "tool_call", id: "p", name: "apply_patch", input: { input: patch("*** Update File: src/a.ts", "@@", "-x", "+y", "*** Delete File: b.ts") } };
  assert.match(toolLabel(call.name), /Modifica|Edits/); assert.match(toolArg(call), /a\.ts, b\.ts/);
});

test("in chat a patch shows its files once, a refused patch its reason, and a model change stays visible", () => {
  const theme = new Proxy({}, { get: () => (text: string) => text }) as TuiTheme;
  const shown = (events: readonly AgentEvent[]): string => {
    const input = new BottomInput({ promptText: () => ">", footerLines: () => [], hint: () => "", completion: () => null, onSubmit: async () => {}, onQuit: () => {} });
    const probe = input as unknown as { active: boolean; render(): void; renderedLog(): readonly string[] };
    probe.active = true; probe.render = () => {};
    const sink = makeSink(theme, () => 120, process.cwd(), {}, input);
    try { for (const event of events) sink(event); return plainText(probe.renderedLog().join("\n")); }
    finally { sink.close(); input.setStatus(null); probe.active = false; }
  };
  const outer: ToolCallPart = { type: "tool_call", id: "p", name: "apply_patch", input: { input: patch("*** Update File: src/a.ts", "@@", "-vecchia", "+nuova") } };
  const inner: ToolCallPart = { type: "tool_call", id: "n", name: "edit_file", input: { path: "src/a.ts", old_string: "vecchia\n", new_string: "nuova\n" } };
  const output = "modificato: src/a.ts\n@@ -1,1 +1,1 @@\n-vecchia\n+nuova";
  const applied = shown([{ type: "tool_call", call: outer }, { type: "tool_call", call: inner, parentId: "p" },
    { type: "tool_result", result: { type: "tool_result", callId: "n", output }, parentId: "p" }, { type: "tool_result", result: { type: "tool_result", callId: "p", output } }]);
  assert.equal(applied.match(/a\.ts/g)?.length, 1, applied); assert.match(applied, /nuova/); assert.doesNotMatch(applied, /apply_patch|Begin Patch/);
  const refused = shown([{ type: "tool_call", call: outer }, { type: "tool_result", result: { type: "tool_result", callId: "p", isError: true, output: "errore: patch non applicata, nessun file modificato.\nsrc/a.ts: testo da cambiare non trovato" } }]);
  assert.match(refused, /nessun file modificato/); assert.match(refused, /testo da cambiare non trovato/); assert.doesNotMatch(refused, /apply_patch/);
  const changed = shown([{ type: "status", category: "fallback", label: "x", from: "a/uno", to: "b/due", reason: "quota" }]);
  assert.match(changed, /a\/uno.*b\/due/);
});
