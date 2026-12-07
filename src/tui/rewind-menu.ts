import { relative } from "node:path";
import { RewindStore } from "../core/rewind.js";
import type { Harness } from "../core/bootstrap.js";
import type { PluginPanelOptions } from "./plugin-editor.js";
import { selectOption } from "./selector.js";

export async function showRewindMenu(harness: Harness, opts: PluginPanelOptions): Promise<boolean> {
  const store = new RewindStore(harness.config.cwd, harness.config.sessionDir, harness.session.id, harness.fsRoots);
  const branch = new Set(harness.session.nodeChain().map(node => node.id));
  const items = store.list().filter(item => item.endHead === undefined ? item.head === null || branch.has(item.head) : item.endHead !== null && branch.has(item.endHead));
  const common = { ...opts, commandList: true, wide: true, fullHeight: true };
  const show = async (lines: readonly string[]) => { await selectOption({ ...common, title: "/rewind", hint: "Esc / Invio · torna alla chat",
    options: lines.map(line => ({ label: line, detail: "", value: "close" })) }); };
  if (!items.length) { await show(["Nessun checkpoint disponibile per questa conversazione."]); return false; }
  const selected = await selectOption({ ...common, title: "/rewind", hint: "Ripristina lo stato precedente a una richiesta · le modifiche esterne vengono protette",
    options: [...items].reverse().map(item => ({ label: item.prompt || "Richiesta con allegati", detail: `${new Date(item.at).toLocaleString()} · ${Object.keys(item.files).length} file`, value: item.id })) });
  if (!selected) return false;
  const checkpoint = items.find(item => item.id === selected.value)!;
  const files = store.plan(checkpoint.id).map(entry => relative(harness.config.cwd, entry.file.path));
  const action = await selectOption({ ...common, title: "/rewind · ripristino", hint: files.length ? files.join(" · ") : "Nessuna modifica ai file registrata",
    options: [
      { label: "Codice e conversazione", detail: "Ripristina i file e torna prima della richiesta selezionata", value: "both" },
      { label: "Solo codice", detail: "Ripristina i file mantenendo la conversazione", value: "code" },
      { label: "Solo conversazione", detail: "Torna prima della richiesta senza modificare i file", value: "chat" },
    ] });
  if (!action) return false;
  const approved = await selectOption({ ...common, title: "/rewind · conferma", hint: `${checkpoint.prompt}\n${files.join("\n")}`,
    options: [{ label: "Ripristina", detail: action.label, value: true }, { label: "Annulla", detail: "Mantieni lo stato corrente", value: false }] });
  if (!approved?.value || opts.signal.aborted) return false;
  if (action.value !== "chat") store.restore(checkpoint.id);
  if (action.value !== "code" && !harness.session.checkout(checkpoint.head)) throw new Error("Checkpoint della conversazione non disponibile");
  await show([`Ripristino completato: ${action.label}`, ...files]);
  return true;
}
