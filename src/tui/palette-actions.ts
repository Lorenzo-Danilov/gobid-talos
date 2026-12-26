import type { SelectOption } from "./selector.js";
import { tr } from "./i18n.js";
import { actionKeys } from "./key-bindings.js";
import { PALETTE_ACTIONS, type ShortcutKey } from "./palette-list.js";
export { PALETTE_ACTIONS, type ShortcutKey };

export const PALETTE_LINE = "/commands ";
const PREFIX = "action:";

export function paletteOptions(): readonly SelectOption<string>[] {
  return PALETTE_ACTIONS.map(action => ({ key: PREFIX + action.id, label: action.label(), detail: actionKeys(action.id), group: tr("Azioni", "Actions"), value: PREFIX + action.id }));
}

export function paletteShortcut(value: string): ShortcutKey | undefined {
  return PALETTE_ACTIONS.find(action => PREFIX + action.id === value)?.key;
}
