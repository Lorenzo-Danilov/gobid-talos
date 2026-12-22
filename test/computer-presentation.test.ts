import { test } from "node:test";
import assert from "node:assert/strict";
import { computerAction, computerDetails, computerSummary, rememberComputerTargets } from "../src/tui/computer-presentation.js";
import { COMPUTER_TRANSLATIONS } from "../src/tui/i18n-computer-catalog.js";
import { setLanguage } from "../src/tui/i18n.js";
import { callActivity } from "../src/tui/live-activity.js";
import { permissionQuestion } from "../src/tui/permission-question.js";
import { toolArg, toolLabel } from "../src/tui/tool-presentation.js";
import { activityHeadline } from "../src/tui/transcript-verbosity.js";

setLanguage("it");
const action = (name: string, input: Record<string, unknown> = {}): string => computerAction({ name, input });
const inspect = JSON.stringify({ ok: true, status: "success", summary: "2 controlli disponibili.", attached: { title: "Company OS - Google Chrome" }, targetCount: 2,
  targets: [{ targetId: "ui-new", type: "Button", name: "Nuova conversazione" }, { targetId: "ui-box", type: "Edit", name: "Chiedi, allega o tagga con @" }, { targetId: "ui-bare", type: "Edit", name: "" }] });

test("computer actions read as sentences and use the names seen in the window instead of ids", () => {
  assert.equal(action("computer_activate", { target_id: "ui-new" }), "Clicca un elemento della finestra");
  rememberComputerTargets(inspect);
  assert.equal(action("computer_activate", { target_id: "ui-new" }), "Clicca “Nuova conversazione”");
  assert.equal(action("computer_activate", { target_id: "ui-bare" }), "Clicca campo di testo");
  assert.equal(action("computer_inspect", { query: "Ricarica", types: ["Button"], refresh: true }), "Legge pulsanti con “Ricarica”");
  assert.equal(action("computer_inspect", { limit: 320, refresh: true }), "Legge cosa c'è nella finestra");
  assert.equal(action("computer_snapshot", { include_image: true }), "Guarda la finestra");
  assert.equal(action("computer_key", { keys: ["CTRL+SHIFT+T"] }), "Preme Ctrl+Maiusc+T");
  assert.equal(action("computer_fill", { target_id: "ui-box", text: "ciao", submit: true }), "Scrive “ciao” in “Chiedi, allega o tagga con @” · e invia");
  assert.equal(action("computer_wait", { for_text: "Invia" }), "Attende che compaia “Invia”");
  assert.equal(action("computer_wait", { ms: 3500 }), "Attende 3,5 s");
});

test("a sequence groups repeated steps and never shows protected values", () => {
  const keys = { action: "key", keys: ["CTRL", "-"] };
  assert.equal(action("computer_batch", { steps: [keys, keys, keys, { action: "wait", delay_ms: 500 }] }), "Esegue 4 passaggi: preme Ctrl+- ×3");
  assert.equal(action("computer_batch", { steps: [{ action: "fill", target_id: "ui-box", vault_secret: "DB_PASSWORD" }] }), "Esegue 1 passaggio: scrive un valore protetto DB_PASSWORD in “Chiedi, allega o tagga con @”");
});

test("results are short outcomes, also for errors and shortened output", () => {
  const call = (name: string) => ({ name, input: {} });
  assert.equal(computerSummary(call("computer_inspect"), inspect), "2 elementi");
  assert.equal(computerSummary(call("computer_inspect"), inspect.slice(0, 190) + " [output compresso]"), "2 elementi");
  assert.equal(computerSummary(call("computer_snapshot"), '{"ok":true,"attached":{"title":"<segreto: 10 caratteri> - Google Chrome"}}'), "Google Chrome");
  assert.equal(computerSummary(call("computer_key"), '{"ok":true,"verificationRequired":true}'), "fatto, effetto da controllare");
  assert.equal(computerSummary(call("computer_attach"), '{"ok":false,"code":"NO_WINDOW","error":"x"}', true), "nessuna finestra da controllare");
  assert.equal(computerSummary(call("computer_batch"), '{"ok":false,"code":"STEP_FAILED","steps":[{"index":1,"ok":false,"error":"Il campo non ha ricevuto il testo."}]}', true), "fermo al passaggio 1: Il campo non ha ricevuto il testo.");
  assert.equal(computerSummary(call("bash"), inspect), null);
});

test("details list window, steps, elements and changes without JSON or ids", () => {
  const found = computerDetails({ name: "computer_inspect", input: {} }, inspect)!;
  assert.match(found, /^2 elementi\nFinestra: Company OS - Google Chrome\nTrovati\n  pulsante “Nuova conversazione”/);
  assert.doesNotMatch(found, /[{}]|ui-new/);
  const batch = computerDetails({ name: "computer_batch", input: { steps: [{ action: "key", keys: ["F5"] }, { action: "activate", target_id: "ui-new" }] } },
    JSON.stringify({ ok: true, steps: [{ index: 1, ok: true }, { index: 2, ok: true }], changeCount: 5, changes: [{ change: "appeared", type: "Button", name: "Invia" }] }))!;
  assert.match(batch, /Passaggi\n  ✓ Preme F5\n  ✓ Clicca “Nuova conversazione”\nCosa è cambiato\n  comparso “Invia”/);
});

test("rows, status line, groups and permissions share the same words", () => {
  const input = { target_id: "ui-new" }, call = { type: "tool_call" as const, id: "c", name: "computer_activate", input };
  assert.equal(toolLabel(call.name) + " " + toolArg(call), "Clicca “Nuova conversazione”");
  assert.equal(callActivity({ id: "c", name: "execute", input: { mode: "call", tool: call.name, args: input } }), "Clicca “Nuova conversazione”");
  assert.equal(activityHeadline([{ tool: call.name, input, state: "ok" }, { tool: "computer_snapshot", input: {}, state: "ok" }]), "2 azioni sul computer · Clicca “Nuova conversazione”, Guarda la finestra");
  assert.match(permissionQuestion("computer_use"), /^Posso usare il computer/);
});

test("every computer text keeps its placeholders in Spanish and German", () => {
  const placeholders = (text: string): string[] => [...text.matchAll(/\{\w+\}/g)].map(match => match[0]).sort();
  for (const [english, ...others] of COMPUTER_TRANSLATIONS) for (const text of others) assert.deepEqual(placeholders(text), placeholders(english), english);
});
