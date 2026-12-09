import { test } from "node:test";
import assert from "node:assert/strict";
import { readableToolSummary } from "../src/tui/readable-tool-presentation.js";
import { toolArg, toolLabel } from "../src/tui/tool-presentation.js";
import { setLanguage } from "../src/tui/i18n.js";

const call = (name: string, input: Record<string, unknown>) => ({ type: "tool_call" as const, id: "c", name, input });

test("browser rows name the site and the page instead of raw JSON", () => {
  setLanguage("it");
  assert.equal(toolLabel("browser_open"), "Browser");
  assert.equal(toolArg(call("browser_open", { url: "http://localhost:8765/index.html" })), "localhost:8765/index.html");
  assert.equal(toolArg(call("browser_open", { url: "https://gobidgroup.com/", forceNew: true })), "gobidgroup.com · nuova pagina");
  assert.equal(toolLabel("browser_screenshot"), "Screenshot");
  assert.equal(toolArg(call("browser_screenshot", { pageId: "page1", width: 1000, height: 1400 })), "page1 · 1000×1400");
  assert.equal(toolArg(call("browser_type", { pageId: "page1", key: "Enter" })), "tasto Enter · page1");
  assert.equal(toolArg(call("browser_click", { pageId: "page1", ref: "r1_2", element: "Accedi" })), "Accedi · page1");
  for (const name of ["browser_open", "browser_screenshot", "browser_type", "browser_click"])
    assert.doesNotMatch(toolArg(call(name, { url: "http://a.b/", pageId: "p" })), /[{}"]/);
});

test("browser results become a short readable summary", () => {
  setLanguage("it");
  const opened = JSON.stringify({ pageId: "page1", url: "http://localhost:8765/", title: "Grafici", text: "PRIVATE", elements: [{}, {}, {}], untrusted: true });
  assert.equal(readableToolSummary(call("browser_open", {}), opened), "Grafici · 3 elementi");
  assert.equal(readableToolSummary(call("browser_open", {}), JSON.stringify({ url: "http://x.dev/a", elements: [] })), "x.dev/a · 0 elementi");
  assert.equal(readableToolSummary(call("browser_screenshot", {}), "Browser screenshot page1 (1000x1400); viewport aggiornato"), "Immagine della pagina page1 · 1000×1400");
  assert.equal(readableToolSummary(call("browser_close", {}), JSON.stringify({ status: "closed" })), "Pagina chiusa");
  assert.equal(readableToolSummary(call("browser_click", {}), JSON.stringify({ status: "done", url: "https://a.dev/" })), "Fatto · a.dev");
  assert.equal(readableToolSummary(call("browser_open", {}), "Playwright non installato"), null);
});

test("workspace_sessions shows the action, the short peer id and the peer labels", () => {
  setLanguage("it");
  assert.equal(toolLabel("workspace_sessions"), "Sessioni");
  assert.equal(toolArg(call("workspace_sessions", {})), "elenco sessioni attive");
  assert.equal(toolArg(call("workspace_sessions", { action: "send", to: "47bca6dd-83d6-4af2", message: "Fatto, grafici\naggiunti" })), "messaggio a 47bca6dd · Fatto, grafici aggiunti");
  assert.equal(readableToolSummary(call("workspace_sessions", {}), JSON.stringify({ id: "1796820117145-95ea", to: "47bca6dd-83d6", status: "queued" })), "Messaggio in coda per 47bca6dd");
  assert.equal(readableToolSummary(call("workspace_sessions", {}), JSON.stringify({ self: "a", peers: [{ id: "47bca6dd-1", label: "Benchmark" }] })), "1 sessione attiva: Benchmark");
  assert.equal(readableToolSummary(call("workspace_sessions", {}), JSON.stringify({ self: "a", peers: [] })), "Nessun'altra sessione attiva");
});

test("process_stop names the shell and explains the outcome", () => {
  setLanguage("it");
  assert.equal(toolLabel("process_stop"), "Interrompi shell");
  assert.equal(toolArg(call("process_stop", { id: "shell11" })), "shell11");
  assert.equal(readableToolSummary(call("process_stop", { id: "shell11" }), "terminato shell11"), "Shell shell11 interrotta");
  assert.equal(readableToolSummary(call("process_stop", { id: "shell11" }), "shell11 is already done."), "Shell shell11 gia' conclusa, nulla da fare");
  setLanguage("en");
  assert.equal(readableToolSummary(call("process_stop", {}), "shell3 is already killed."), "Shell shell3 already stopped, nothing to do");
  setLanguage("it");
  assert.equal(readableToolSummary(call("process_stop", {}), "Shell not found in this conversation."), null);
});

test("gobidgroup_status shows the scope and a count of the plan instead of JSON", () => {
  setLanguage("it");
  assert.equal(toolLabel("gobidgroup_status"), "Lista attività");
  assert.equal(toolArg(call("gobidgroup_status", {})), "intero piano");
  assert.equal(toolArg(call("gobidgroup_status", { group: "api", task: "t01" })), "api/T01");
  const status = (summary: Record<string, unknown>) => JSON.stringify({ scope: "s-mxfx", summary, tasks: [] });
  assert.equal(readableToolSummary(call("gobidgroup_status", {}), status({ total: 5, pending: 2, running: 1, completed: 2, failed: 0 })), "5 attivita' · 1 in corso · 2 da fare · 2 completate");
  assert.equal(readableToolSummary(call("gobidgroup_status", {}), status({ total: 3, completed: 3, all_tasks_completed: true })), "Tutte le 3 attivita' completate");
  assert.equal(readableToolSummary(call("gobidgroup_status", {}), status({ total: 0 })), "Nessun piano attivo");
  setLanguage("en");
  assert.equal(readableToolSummary(call("gobidgroup_status", {}), status({ total: 2, failed: 1, pending: 1 })), "2 tasks · 1 to do · 1 failed");
  setLanguage("it");
  assert.equal(readableToolSummary(call("gobidgroup_status", {}), "errore: gruppo non trovato: x"), null);
});

test("execute wrappers, other languages and hostile text stay readable", () => {
  setLanguage("en");
  const wrapped = call("execute", { mode: "call", tool: "browser_close", args: { pageId: "page1" } });
  assert.equal(readableToolSummary(wrapped, JSON.stringify({ status: "closed" })), "Page closed");
  setLanguage("de");
  assert.equal(readableToolSummary(call("workspace_sessions", {}), JSON.stringify({ peers: [] })), "Keine anderen aktiven Sitzungen");
  setLanguage("it");
  const hostile = toolArg(call("workspace_sessions", { action: "send", to: "x", message: "ok\u001b]0;pwned\u0007\r\nfine" }));
  assert.doesNotMatch(hostile, /[\u0000-\u001f\u007f-\u009f]/);
  assert.equal(readableToolSummary(call("read_file", {}), "{}"), null);
});
