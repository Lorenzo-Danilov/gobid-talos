import type { Harness } from "../core/bootstrap.js";
import { acceptAllowSuggestion, allowSuggestions } from "../core/allow-suggestions.js";
import type { PluginPanelOptions } from "./plugin-editor.js";
import { notifyStatus } from "./command-feedback.js";
import { tr } from "./i18n.js";
import { selectOption } from "./selector.js";

export async function showAllowSuggestions(harness: Harness, opts: PluginPanelOptions): Promise<void> {
  const common = { ...opts, commandList: true, fullHeight: true, wide: true, striped: true, accentRows: true, title: "/permissions" };
  while (!opts.signal.aborted) {
    const found = allowSuggestions({ env: harness.env, cwd: harness.config.cwd, trusted: harness.projectTrusted, sessionDir: harness.config.sessionDir });
    if (!found.length) { notifyStatus(opts.ctl, tr("Nessun comando di sola lettura usato abbastanza spesso da proporre", "No read-only command used often enough to propose")); return; }
    const chosen = await selectOption({ ...common, hint: tr("Comandi di sola lettura che usi spesso. Scegline uno per non dover più confermare", "Read-only commands you use often. Choose one to stop confirming it"),
      options: found.map(item => ({ label: item.rule, detail: tr("{uses} volte in {chats} chat", "{uses} times in {chats} chats", { uses: item.uses, chats: item.chats }), value: item.rule })) });
    if (!chosen) return;
    const accepted = await selectOption({ ...common, hint: chosen.value, options: [
      { label: tr("Annulla", "Cancel"), detail: tr("Continua a chiedere conferma", "Keep asking"), value: false },
      { label: tr("Consenti sempre", "Always allow"), detail: tr("Solo questo comando, scritto proprio così, in tutti i progetti", "Only this command, written exactly like this, in every project"), value: true },
    ] });
    if (!accepted?.value) continue;
    acceptAllowSuggestion(harness.env, chosen.value);
    notifyStatus(opts.ctl, tr("Regola aggiunta: {rule}", "Rule added: {rule}", { rule: chosen.value }));
  }
}
