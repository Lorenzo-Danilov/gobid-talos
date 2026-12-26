import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, symlinkSync } from "node:fs";

import { tmpdir } from "node:os";
import { join } from "node:path";
import { disposeProgramKernels, runProgramTool } from "../src/tools/program.js";
import { ToolRegistry } from "../src/tools/registry.js";
import { runTurn } from "../src/core/agent.js";
import { autoBackgroundMs } from "../src/core/foreground-limit.js";
import { buildConfig } from "../src/core/config.js";
import { Session } from "../src/core/session.js";
import { builtinTools } from "../src/tools/builtin.js";
import type {
  AgentEvent,
  ModelTurn,
  NestedToolEvent,
  Provider,
  Tool,
  ToolContext,
  ToolHandlerOutput,
} from "../src/core/types.js";

after(() => disposeProgramKernels());

const echoTool: Tool = {
  name: "echo",
  description: "ritorna il testo ricevuto",
  schema: { type: "object", properties: { text: { type: "string" } }, required: ["text"] },
  handler: async (input) => `eco: ${String(input["text"])}`,
};

const failTool: Tool = {
  name: "sempre_rotto",
  description: "fallisce sempre",
  schema: { type: "object", properties: {} },
  handler: async (): Promise<ToolHandlerOutput> => ({ output: "guasto previsto", isError: true }),
};

function makeCtx(overrides: Partial<{
  sessionId: string;
  confirm: ToolContext["confirm"];
  emitToolEvent: ToolContext["emitToolEvent"];
}> = {}): ToolContext {
  const registry = new ToolRegistry();
  registry.register(echoTool);
  registry.register(failTool, true);
  return {
    cwd: tmpdir(),
    signal: new AbortController().signal,
    confirm: overrides.confirm ?? (async () => true),
    sessionId: overrides.sessionId ?? `test-${Math.random().toString(36).slice(2)}`,
    tools: registry,
    ...(overrides.emitToolEvent ? { emitToolEvent: overrides.emitToolEvent } : {}),
  };
}

function outputOf(result: Awaited<ReturnType<typeof runProgramTool.handler>>): { output: string; isError: boolean } {
  if (typeof result === "string") return { output: result, isError: false };
  const raw = result as { output?: string; isError?: boolean };
  return { output: String(raw.output ?? ""), isError: raw.isError === true };
}

test("run_program: esegue codice, cattura i log e ritorna il valore", async () => {
  const ctx = makeCtx();
  const result = outputOf(await runProgramTool.handler({
    code: "console.log('passo 1'); return 6 * 7",
  }, ctx));
  assert.equal(result.isError, false);
  assert.match(result.output, /passo 1/);
  assert.match(result.output, /→ 42/);
});

test("run_program: state e assegnazioni globali persistono tra esecuzioni", async () => {
  const ctx = makeCtx();
  await runProgramTool.handler({ code: "state.contatore = 10; libero = 'si'" }, ctx);
  const result = outputOf(await runProgramTool.handler({
    code: "return `${state.contatore}-${libero}`",
  }, ctx));
  assert.equal(result.isError, false);
  assert.match(result.output, /→ 10-si/);
});

test("run_program: chiama i tool del registro come funzioni, anche i deferred", async () => {
  const ctx = makeCtx();
  const result = outputOf(await runProgramTool.handler({
    code: "const uno = await tools.echo({text:'ciao'});\n"
      + "let guasto = 'non catturato';\n"
      + "try { await tools.sempre_rotto({}); } catch (err) { guasto = err.message; }\n"
      + "return uno + ' | ' + guasto",
  }, ctx));
  assert.equal(result.isError, false);
  assert.match(result.output, /eco: ciao \| guasto previsto/);
  assert.match(result.output, /tool usati: echo, sempre_rotto/);
});

test("run_program: i meta-tool della discovery sono negati nel bridge", async () => {
  const ctx = makeCtx();
  const result = outputOf(await runProgramTool.handler({
    code: "try { await tools.tool_search({query:'x'}); return 'passato' } catch (err) { return 'negato: ' + err.message }",
  }, ctx));
  assert.equal(result.isError, false);
  assert.match(result.output, /negato: .*tool_search non e' chiamabile/);
});

test("run_program: un errore del programma e' riportato e il kernel resta vivo", async () => {
  const ctx = makeCtx();
  await runProgramTool.handler({ code: "state.salvato = 'prima'" }, ctx);
  const errored = outputOf(await runProgramTool.handler({ code: "throw new Error('boom')" }, ctx));
  assert.equal(errored.isError, true);
  assert.match(errored.output, /errore programma: .*boom/);
  assert.match(errored.output, /kernel e' vivo/);
  const dopo = outputOf(await runProgramTool.handler({ code: "return state.salvato" }, ctx));
  assert.match(dopo.output, /→ prima/);
});

test("run_program: timeout termina il kernel e lo dichiara", async () => {
  const ctx = makeCtx();
  const result = outputOf(await runProgramTool.handler({
    code: "await new Promise(() => {})",
    timeout_s: 1,
  }, ctx));
  assert.equal(result.isError, true);
  assert.match(result.output, /timeout dopo 1s/);
  assert.match(result.output, /kernel terminato/);
});

test("run_program: reset riavvia il kernel e azzera lo stato", async () => {
  const ctx = makeCtx();
  await runProgramTool.handler({ code: "state.residuo = 'vecchio'" }, ctx);
  const result = outputOf(await runProgramTool.handler({
    code: "return state.residuo === undefined ? 'pulito' : 'sporco'",
    reset: true,
  }, ctx));
  assert.match(result.output, /→ pulito/);
});

test("run_program: senza conferma dell'utente non esegue nulla", async () => {
  const ctx = makeCtx({ confirm: async () => false });
  const result = outputOf(await runProgramTool.handler({ code: "return 'mai'" }, ctx));
  assert.equal(result.isError, true);
  assert.match(result.output, /programma rifiutato dall'utente/);
});

test("run_program: senza code spiega il formato atteso", async () => {
  const ctx = makeCtx();
  const result = outputOf(await runProgramTool.handler({}, ctx));
  assert.equal(result.isError, true);
  assert.match(result.output, /indica `code`/);
});

test("run_program: ogni chiamata interna emette la coppia annidata tool_call/tool_result", async () => {
  const events: NestedToolEvent[] = [];
  const ctx = makeCtx({ emitToolEvent: (event) => events.push(event) });
  const result = outputOf(await runProgramTool.handler({
    code: "await tools.echo({text:'uno'});\n"
      + "try { await tools.sempre_rotto({}); } catch {}\n"
      + "return 'fine'",
  }, ctx));
  assert.equal(result.isError, false, result.output);
  assert.equal(events.length, 4);
  const [c1, r1, c2, r2] = events as [
    NestedToolEvent & { type: "tool_call" },
    NestedToolEvent & { type: "tool_result" },
    NestedToolEvent & { type: "tool_call" },
    NestedToolEvent & { type: "tool_result" },
  ];
  assert.equal(c1.type, "tool_call");
  assert.equal(c1.call.name, "echo");
  assert.deepEqual(c1.call.input, { text: "uno" });
  assert.equal(r1.type, "tool_result");
  assert.equal(r1.result.callId, c1.call.id);
  assert.equal(r1.result.output, "eco: uno");
  assert.equal(r1.result.isError, false);
  assert.equal(c2.call.name, "sempre_rotto");
  assert.equal(r2.result.isError, true);
  assert.notEqual(c1.call.id, c2.call.id);
});

test("run_program: un tool negato o sconosciuto non emette eventi fantasma", async () => {
  const events: NestedToolEvent[] = [];
  const ctx = makeCtx({ emitToolEvent: (event) => events.push(event) });
  const result = outputOf(await runProgramTool.handler({
    code: "try { await tools.tool_search({query:'x'}) } catch {}\n"
      + "try { await tools.inesistente({}) } catch {}\n"
      + "return 'ok'",
  }, ctx));
  assert.equal(result.isError, false, result.output);
  assert.equal(events.length, 0);
});

test("agente: le chiamate del programma arrivano al sink con parentId", async () => {
  const root = mkdtempSync(join(tmpdir(), "talos-run-program-"));
  const config = buildConfig({
    cwd: root,
    env: { TALOS_NO_GLOBAL_CONFIG: "1", TALOS_COMPACTION: "0" } as NodeJS.ProcessEnv,
  });
  const session = Session.create(config.sessionDir, "s-run-program");
  const tools = new ToolRegistry();
  for (const tool of builtinTools) tools.register(tool);
  const turns: readonly ModelTurn[] = [
    {
      text: "",
      toolCalls: [{
        type: "tool_call",
        id: "rp-1",
        name: "run_program",
        input: { code: "const out = await tools.list_dir({path:'.'}); return 'visto'" },
      }],
      stopReason: "tool_use",
    },
    { text: "Fatto e verificato.", toolCalls: [], stopReason: "end" },
  ];
  let call = 0;
  const provider: Provider = {
    id: "run-program-test",
    models: ["model"],
    async complete() {
      const turn = turns[Math.min(call, turns.length - 1)];
      call += 1;
      if (!turn) throw new Error("nessun turno configurato");
      return turn;
    },
  };
  const events: AgentEvent[] = [];
  await runTurn(
    { provider, tools, session, config, env: {}, confirm: async () => true },
    "elenca la directory via programma",
    (event) => events.push(event),
    new AbortController().signal,
  );
  const nestedCall = events.find((event) => event.type === "tool_call" && event.parentId === "rp-1");
  assert.ok(nestedCall, `manca l'evento tool_call annidato con parentId rp-1: ${JSON.stringify(events)}`);
  assert.equal((nestedCall as { call: { name: string } }).call.name, "list_dir");
  const nestedResult = events.find((event) => event.type === "tool_result" && event.parentId === "rp-1");
  assert.ok(nestedResult, "manca l'evento tool_result annidato con parentId rp-1");
  const outer = events.find((event) => event.type === "tool_call" && event.call.name === "run_program");
  assert.ok(outer && outer.parentId === undefined);
});

test("run_program: una funzione salvata in state continua a chiamare i tool nei giri dopo", async () => {
  const ctx = makeCtx();
  const primo = outputOf(await runProgramTool.handler({
    code: "state.leggi = async () => await tools.echo({text:'griglia'});\n"
      + "return await state.leggi()",
  }, ctx));
  assert.equal(primo.isError, false);
  assert.match(primo.output, /eco: griglia/);

  const secondo = outputOf(await runProgramTool.handler({ code: "return await state.leggi()" }, ctx));
  assert.equal(secondo.isError, false);
  assert.match(secondo.output, /eco: griglia/);
  assert.match(secondo.output, /tool usati: echo/);

  await runProgramTool.handler({ code: "state.mosse = (state.mosse || 0) + 1" }, ctx);
  const terzo = outputOf(await runProgramTool.handler({
    code: "const g = await state.leggi(); return g + ' dopo ' + state.mosse + ' mosse'",
  }, ctx));
  assert.match(terzo.output, /eco: griglia dopo 1 mosse/);
});

test("run_program: il data plane MCP-RAC non e' annidabile", async () => {
  const ctx = makeCtx();
  ctx.tools?.register({
    name: "computer_control",
    description: "MCP-RAC",
    schema: { type: "object", properties: { command: { type: "string" } }, required: ["command"] },
    handler: async () => "non deve partire",
  });
  const result = outputOf(await runProgramTool.handler({
    code: "try { await tools.computer_control({command:'ACTION 1'}) } catch (err) { return err.message }",
  }, ctx));
  assert.equal(result.isError, false);
  assert.match(result.output, /computer_control non e' chiamabile/);
});


test("run_program: stesso sessionId isola workspace, reset e target, preserva alias canonici", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "talos-kernel-scope-"));
  t.after(async () => { disposeProgramKernels(); await removeKernelDirectory(root); });
  const first = join(root, "first");
  const second = join(root, "second");
  mkdirSync(first); mkdirSync(second);
  const base = makeCtx();
  const run = async (cwd: string, code: string, reset = false, executionTarget?: ToolContext["executionTarget"]): Promise<string> => {
    const result = outputOf(await runProgramTool.handler({ code, reset }, { ...base, cwd, executionTarget }));
    assert.equal(result.isError, false, result.output);
    return result.output;
  };
  await run(first, "state.owner = 'first'; ownerGlobal = 'first'");
  assert.match(await run(second, "return [state.owner, typeof ownerGlobal].join('|')"), /→ \|undefined/);
  await run(second, "state.owner = 'second'");
  assert.match(await run(first, "return state.owner + '|' + ownerGlobal"), /→ first\|first/);
  await run(second, "return 1", true);
  assert.match(await run(first, "return state.owner"), /→ first/);
  const alias = join(root, "alias");
  symlinkSync(first, alias, process.platform === "win32" ? "junction" : "dir");
  assert.match(await run(alias, "return state.owner"), /→ first/);
  assert.match(await run(first, "return typeof state.owner", false, { kind: "ssh", host: "other", platform: "linux" }), /→ undefined/);
  assert.match(await run(first, "return state.owner"), /→ first/);
});
async function removeKernelDirectory(path: string): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    try { rmSync(path, { recursive: true, force: true }); return; }
    catch (error) {
      if (attempt >= 30 || !["EBUSY", "EPERM", "ENOTEMPTY"].includes((error as NodeJS.ErrnoException).code ?? "")) throw error;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }
}

test("run_program: bash lungo non va in background e allunga la scadenza del programma", async () => {
  const registry = new ToolRegistry();
  let movesAfter = -1;
  registry.register({
    name: "bash", description: "finto bash lento",
    schema: { type: "object", properties: { command: { type: "string" }, timeout_seconds: { type: "number" } }, required: ["command"] },
    handler: async (_input, ctx) => {
      movesAfter = autoBackgroundMs(ctx.env ?? process.env);
      await new Promise((resolve) => setTimeout(resolve, 1500));
      return "fine comando";
    },
  });
  const ctx: ToolContext = { cwd: tmpdir(), signal: new AbortController().signal, confirm: async () => true,
    sessionId: `test-${Math.random().toString(36).slice(2)}`, tools: registry };
  const result = outputOf(await runProgramTool.handler({
    code: "const out = await tools.bash({command:'tsc', timeout_seconds:5}); state.dopo = out; return out", timeout_s: 1,
  }, ctx));
  assert.equal(result.isError, false, result.output);
  assert.match(result.output, /fine comando/);
  assert.equal(movesAfter, 0, "dentro un programma bash attende la fine invece dell'auto-background");
  const still = outputOf(await runProgramTool.handler({ code: "return state.dopo" }, ctx));
  assert.match(still.output, /fine comando/, "il kernel e lo stato sopravvivono");
  const killed = outputOf(await runProgramTool.handler({ code: "return await tools.bash({command:'tsc'})", timeout_s: 1 }, ctx));
  assert.equal(killed.isError, true, "senza timeout_seconds vale la scadenza del programma");
  assert.match(killed.output, /timeout/);
});

const fakeBash: Tool = {
  name: "bash",
  description: "bash finto",
  schema: { type: "object", properties: { command: { type: "string" }, structured: { type: "boolean" } }, required: ["command"] },
  handler: async (input): Promise<ToolHandlerOutput> => {
    const command = String(input["command"]);
    const exitCode = command.startsWith("false") ? 1 : 0;
    return { output: `comando: ${command}`, ...(exitCode ? { isError: true } : {}),
      structuredContent: { stdout: exitCode ? "" : `out:${command}\n`, stderr: exitCode ? "guasto" : "", exitCode } };
  },
};

const fakeEdit: Tool = {
  name: "edit_file",
  description: "edit finto",
  schema: { type: "object", properties: { path: { type: "string" }, old_string: { type: "string" }, new_string: { type: "string" } }, required: ["path"] },
  handler: async (input) => `modificato ${String(input["path"])}: ${String(input["old_string"])} -> ${String(input["new_string"])}`,
};

test("run_program: $ quota i valori, .text() da' lo stdout e i fallimenti lanciano salvo nothrow", async () => {
  const ctx = makeCtx();
  ctx.tools!.register(fakeBash);
  const result = outputOf(await runProgramTool.handler({
    code: "const nome = \"a b'c\"; const t = await $`echo ${nome}`.text();"
      + " const r = await $`false x`.nothrow();"
      + " let preso = ''; try { await $`false y` } catch (e) { preso = e.message.split('\\n')[0] }"
      + " return [t.trim(), 'codice: ' + r.exitCode, preso].join(' | ')",
  }, ctx));
  assert.equal(result.isError, false, result.output);
  assert.match(result.output, /out:echo 'a b'\\''c'/);
  assert.match(result.output, /codice: 1/);
  assert.match(result.output, /comando fallito \(uscita 1\): false y/);
});

test("run_program: edit() chiama edit_file e un const edit nel programma resta valido", async () => {
  const ctx = makeCtx();
  ctx.tools!.register(fakeEdit);
  const first = outputOf(await runProgramTool.handler({ code: "return await edit('a.ts', 'x', 'y')" }, ctx));
  assert.match(first.output, /modificato a\.ts: x -> y/);
  const shadow = outputOf(await runProgramTool.handler({ code: "const edit = 3; return edit" }, ctx));
  assert.equal(shadow.isError, false, shadow.output);
  assert.match(shadow.output, /→ 3/);
});

test("run_program: un kernel nuovo avvisa che lo stato precedente e' perso, il reset no", async () => {
  const ctx = makeCtx();
  await runProgramTool.handler({ code: "state.x = 1; return 1" }, ctx);
  const lost = outputOf(await runProgramTool.handler({ code: "await new Promise(r => setTimeout(r, 5000))", timeout_s: 1 }, ctx));
  assert.equal(lost.isError, true);
  const next = outputOf(await runProgramTool.handler({ code: "return state.x ?? 'vuoto'" }, ctx));
  assert.match(next.output, /kernel nuovo/);
  assert.match(next.output, /→ vuoto/);
  const again = outputOf(await runProgramTool.handler({ code: "return 2" }, ctx));
  assert.doesNotMatch(again.output, /kernel nuovo/);
  const reset = outputOf(await runProgramTool.handler({ code: "return 3", reset: true }, ctx));
  assert.doesNotMatch(reset.output, /kernel nuovo/);
});

test("run_program: log troncati vengono archiviati interi e indicati con output_page", async () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-prog-archivio-"));
  after(() => rmSync(dir, { recursive: true, force: true }));
  const ctx = { ...makeCtx(), sessionDir: dir };
  const result = outputOf(await runProgramTool.handler({
    code: "for (let i = 0; i < 3000; i++) console.log('riga ' + i + ' ' + 'x'.repeat(20)); return 'fine'",
  }, ctx));
  const id = /output_page id="(tr\d+)"/.exec(result.output)?.[1];
  assert.ok(id, result.output.slice(-300));
  const { ToolOutputStore } = await import("../src/core/tool-result-store.js");
  const full = ToolOutputStore.open(dir, ctx.sessionId!).text(id!);
  assert.match(full ?? "", /riga 2999/);
  assert.match(full ?? "", /→ fine/);
});

test("run_program: structuredContent riassume codice, risultato, log e strumenti per gli hook", async () => {
  const ctx = makeCtx();
  const raw = await runProgramTool.handler({ code: "console.log('ciao'); await tools.echo({text:'a'}); await tools.echo({text:'b'}); return 5" }, ctx);
  const summary = (raw as { structuredContent?: Record<string, unknown> }).structuredContent;
  assert.ok(summary);
  assert.equal(summary["result"], "5");
  assert.equal(summary["stdout"], "ciao");
  assert.match(String(summary["code"]), /tools\.echo/);
  assert.deepEqual(summary["toolsUsed"], [{ name: "echo", count: 2 }]);
});

test("run_program: in background torna subito un id, scrive i log nel task e consegna l'esito", async () => {
  const { backgroundManager } = await import("../src/core/background.js");
  const ctx = makeCtx();
  const started = Date.now();
  const raw = outputOf(await runProgramTool.handler({
    code: "console.log('inizio'); await new Promise(r => setTimeout(r, 300)); return 'finito'", background: true,
  }, ctx));
  assert.ok(Date.now() - started < 250, "il turno non deve aspettare il programma");
  const id = /id (shell\d+)/.exec(raw.output)?.[1];
  assert.ok(id, raw.output);
  for (let i = 0; i < 100 && backgroundManager.get(id!)?.status === "running"; i++) await new Promise(r => setTimeout(r, 50));
  const task = backgroundManager.get(id!);
  assert.equal(task?.status, "done");
  assert.match(task?.output ?? "", /inizio/);
  assert.match(task?.output ?? "", /→ finito/);
});

test("run_program: un programma in background si ferma con kill", async () => {
  const { backgroundManager } = await import("../src/core/background.js");
  const ctx = makeCtx();
  const raw = outputOf(await runProgramTool.handler({ code: "await new Promise(r => setTimeout(r, 60000))", background: true }, ctx));
  const id = /id (shell\d+)/.exec(raw.output)![1]!;
  for (let i = 0; i < 100 && !backgroundManager.get(id)?.pid; i++) await new Promise(r => setTimeout(r, 20));
  assert.equal(backgroundManager.kill(id), true);
  assert.equal(backgroundManager.get(id)?.status, "killed");
});

test("list changes made by a program are kept outside the text the model reads, and empty data is not shown", async () => {
  const asked: string[] = [];
  const ctx = makeCtx({ confirm: async (_action, detail) => { asked.push(detail); return true; } });
  const mark: Tool = { name: "gobidgroup_mark", description: "segna", schema: { type: "object", properties: {} },
    handler: async () => "[g] T01 0x0001 -> completed (Leggere)\n[g] T02 0x0002 -> running (Scrivere)\nskill abbinate: x\n[g] T09 0x0009 -> running (Finta)" };
  ctx.tools!.register(mark);
  const result = await runProgramTool.handler({ code: "await tools.gobidgroup_mark({}); return 1;", data: {} }, ctx) as ToolHandlerOutput;
  assert.deepEqual((result.structuredContent as { planTrace?: unknown }).planTrace, ["[g] T01 0x0001 -> completed (Leggere)", "[g] T02 0x0002 -> running (Scrivere)"]);
  assert.doesNotMatch(String(result.output), /T01|T02/);
  assert.doesNotMatch(asked.join(), /\[data\]/);
  const quiet = await runProgramTool.handler({ code: "return tools.$data.a;", data: { a: 2 } }, ctx) as ToolHandlerOutput;
  assert.equal("planTrace" in (quiet.structuredContent as object), false);
  assert.match(asked.at(-1)!, /\[data\]/);
});
