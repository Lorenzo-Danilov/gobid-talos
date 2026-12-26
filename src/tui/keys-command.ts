import { tr } from "./i18n.js";
import { activeBindings, actionKeys, issueText, KEY_ACTIONS, loadKeyBindings, resolveBindings, saveKeyBinding, useKeyBindings, type BindingIssue, type KeyAction } from "./key-bindings.js";
import { strokesLabel } from "./key-strokes.js";
import type { MenuFrame } from "./menu-dialogs.js";
import type { PanelInputOptions } from "./input-panel.js";
import { selectOption } from "./selector.js";

export interface KeysCommandHost {
  readonly env: NodeJS.ProcessEnv;
  readonly notify: (text: string, failed?: boolean) => void;
  readonly refresh: () => void;
  readonly frame?: MenuFrame;
  readonly prompt?: (label: string, options?: PanelInputOptions) => Promise<string | null>;
  readonly choose?: typeof selectOption;
}

const RESET = new Set(["default", "reset"]);
const OFF = new Set(["off", "none"]);

const customBindings = (): Record<string, readonly string[]> => Object.fromEntries(KEY_ACTIONS.flatMap(action => {
  const bound = activeBindings().keys.get(action.id) ?? [];
  return bound.join() === action.defaults.join() ? [] : [[action.id, bound]];
}));

export function startupKeyBindings(env: NodeJS.ProcessEnv): readonly BindingIssue[] {
  const bindings = loadKeyBindings(env);
  useKeyBindings(bindings);
  return bindings.issues;
}

function change(host: KeysCommandHost, action: KeyAction, typed: string): boolean {
  const value = typed.trim().toLowerCase(), restore = RESET.has(value), wanted = OFF.has(value) ? [] : value.split(",").map(part => part.trim()).filter(Boolean);
  if (!restore) {
    const preview = resolveBindings({ ...Object.fromEntries(Object.entries(customBindings()).filter(([id]) => id !== action.id)), [action.id]: wanted });
    const refused = preview.issues.find(issue => issue.kind !== "file" && issue.action === action.id);
    if (refused) { host.notify(issueText(refused), true); return false; }
  }
  if (!saveKeyBinding(host.env, action.id, restore ? undefined : wanted.length === 1 ? wanted[0]! : wanted.length ? wanted : null)) {
    host.notify(tr("Scorciatoia non salvata: controlla keybindings.json", "Shortcut not saved: check keybindings.json"), true);
    return false;
  }
  startupKeyBindings(host.env); host.refresh();
  const lost = activeBindings().issues.filter(issue => issue.kind === "conflict" && issue.other === action.id);
  host.notify([tr("{action}: {keys}", "{action}: {keys}", { action: action.label(), keys: actionKeys(action.id) || tr("nessun tasto", "no key") }), ...lost.map(issueText)].join(" · "));
  return true;
}

async function edit(host: KeysCommandHost, action: KeyAction, choose: typeof selectOption): Promise<void> {
  const picked = await choose<unknown>({ ...host.frame!, title: action.label(), commandList: true, hint: actionKeys(action.id) || tr("nessun tasto", "no key"), options: [
    { key: "write", label: tr("Scrivi i nuovi tasti", "Type the new keys"), detail: tr("Per esempio alt+y, f5 oppure ctrl+x ctrl+s", "For example alt+y, f5 or ctrl+x ctrl+s"), value: "write" },
    { key: "default", label: tr("Rimetti quelli di partenza", "Restore the original ones"), detail: action.defaults.map(strokesLabel).join(" / "), value: "default" },
    { key: "off", label: tr("Togli la scorciatoia", "Remove the shortcut"), detail: tr("L'azione resta nei comandi, se c'è", "The action stays in the commands, if there is one"), value: "off" },
  ] });
  if (!picked) return;
  const typed = picked.value === "write" ? await host.prompt?.(tr("Nuovi tasti per: {action}", "New keys for: {action}", { action: action.label() }), { panelTitle: "/keys", placeholder: "alt+y" }) : String(picked.value);
  if (typed?.trim()) change(host, action, typed);
}

export async function runKeysCommand(args: string, host: KeysCommandHost): Promise<void> {
  const [name = "", ...rest] = args.trim().split(/\s+/), keys = rest.join(" "), choose = host.choose ?? selectOption;
  startupKeyBindings(host.env); host.refresh();
  if (RESET.has(name)) {
    if (!saveKeyBinding(host.env, undefined, undefined)) return host.notify(tr("Scorciatoia non salvata: controlla keybindings.json", "Shortcut not saved: check keybindings.json"), true);
    startupKeyBindings(host.env); host.refresh();
    return host.notify(tr("Scorciatoie tornate come all'inizio", "Shortcuts are back to the original ones"));
  }
  const action = KEY_ACTIONS.find(item => item.id === name);
  if (name && !action) return host.notify(tr("Azione sconosciuta: {action}", "Unknown action: {action}", { action: name }) + " · " + KEY_ACTIONS.map(item => item.id).join(", "), true);
  if (action && keys) { change(host, action, keys); return; }
  if (action) { host.notify(tr("{action}: {keys}", "{action}: {keys}", { action: action.label(), keys: actionKeys(action.id) || tr("nessun tasto", "no key") })); return; }
  if (!host.frame) return host.notify(KEY_ACTIONS.map(item => item.id + " " + (actionKeys(item.id) || "off")).join(" · "));
  let current: string | undefined;
  while (!host.frame.signal?.aborted) {
    const issues = activeBindings().issues;
    const picked = await choose<unknown>({ ...host.frame, title: tr("Scorciatoie", "Shortcuts"), commandList: true, wide: true, fullHeight: true, striped: true, filterable: true,
      ...(current ? { initialKey: current } : {}),
      hint: issues.length ? issues.map(issueText).join(" · ") : tr("Invio cambia i tasti · Ctrl+C ed Esc restano fissi", "Enter changes the keys · Ctrl+C and Esc stay fixed"),
      searchPlaceholder: tr("Cerca un'azione o un tasto", "Search an action or a key"),
      options: KEY_ACTIONS.map(item => ({ key: item.id, label: item.label(), detail: (actionKeys(item.id) || tr("nessun tasto", "no key")) + " · " + item.id, value: item.id })) });
    const chosen = KEY_ACTIONS.find(item => item.id === picked?.value);
    if (!chosen) return;
    current = chosen.id;
    await edit(host, chosen, choose);
  }
}
