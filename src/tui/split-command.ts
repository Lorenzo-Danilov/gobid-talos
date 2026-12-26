import { withKeys } from "./key-bindings.js";
import { newParallelChat, switchChat, type ChatNavigation } from "./parallel-chat-wiring.js";
import { SPLIT_MIN_COLUMNS, type SplitView } from "./split-view.js";
import { tr } from "./i18n.js";

export interface SplitNavigation extends ChatNavigation {
  readonly split: () => SplitView | undefined;
  readonly columns: () => number;
  readonly refresh: () => void;
}

function latestOther(nav: SplitNavigation, viewed: string): string | undefined {
  if (viewed !== "main") return "main";
  return [...nav.host().chats.list()].sort((a, b) => b.updatedAt - a.updatedAt)[0]?.id;
}

function show(nav: SplitNavigation, split: SplitView, id: string): void {
  split.open(id);
  if (nav.columns() < SPLIT_MIN_COLUMNS) nav.notify(tr("Allarga il terminale ad almeno {count} colonne per vedere le due chat", "Widen the terminal to at least {count} columns to see both chats", { count: SPLIT_MIN_COLUMNS }));
  nav.refresh();
}

export function swapSplit(nav: SplitNavigation): void {
  const other = nav.split()?.other;
  if (!other) { nav.notify(withKeys(tr("Nessuna chat affiancata: aprila con Alt+L", "No chat alongside: open one with Alt+L")), true); return; }
  if (nav.host().ids().includes(other)) switchChat(nav, other);
  else nav.view(other);
}

export async function toggleSplit(nav: SplitNavigation): Promise<void> {
  const split = nav.split();
  if (!split) { nav.notify(tr("Le due chat affiancate non sono disponibili in questo terminale", "Side-by-side chats are not available in this terminal"), true); return; }
  if (split.other) { split.close(); nav.refresh(); return; }
  const other = latestOther(nav, nav.viewed());
  if (other) { show(nav, split, other); return; }
  await newParallelChat(nav);
  if (nav.viewed() !== "main") show(nav, split, "main");
}

export async function runSplitCommand(nav: SplitNavigation, argument: string): Promise<void> {
  const value = argument.trim().toLowerCase(), split = nav.split();
  if (!split || !value) return toggleSplit(nav);
  if (value === "swap" || value === "scambia") { swapSplit(nav); return; }
  if (value === "close" || value === "chiudi") { split.close(); nav.refresh(); return; }
  const id = /^[1-9]$/.test(value) ? nav.host().ids()[Number(value) - 1] : undefined;
  if (!id) { nav.notify(tr("Usa /split, /split 2, /split swap o /split close", "Use /split, /split 2, /split swap or /split close"), true); return; }
  if (id === nav.viewed()) { nav.notify(tr("Questa chat è già a sinistra: scegline un'altra", "This chat is already on the left: choose another one"), true); return; }
  show(nav, split, id);
}
