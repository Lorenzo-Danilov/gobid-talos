import { wrapStyledLine } from "./sidebar-layout.js";
import { tr } from "./i18n.js";

const blueLink = (label: string, url: string): string =>
  `\x1b]8;;${url}\x1b\\\x1b[38;2;85;170;255m${label}\x1b[0m\x1b]8;;\x1b\\`;

const TIP_IDS = ["site", "theme", "rewind", "details", "model", "resume", "help"] as const;

export function waitingTip(elapsedMs: number, choose?: (slot: number, candidates: readonly { id: string; label: string }[]) => string | null | undefined): string | null {
  if (!Number.isFinite(elapsedMs) || elapsedMs < 12_000) return null;
  const slot = Math.floor((elapsedMs - 12_000) / 30_000);
  if ((elapsedMs - 12_000) % 30_000 >= 12_000) return null;
  const tips = [
    tr("Tip: visita {link}.", "Tip: visit {link}.", { link: blueLink("GobidGroup", "https://gobidgroup.com") }),
    tr("Tip: /theme cambia i colori di GobidGroup Talos.", "Tip: /theme changes the GobidGroup Talos colors."),
    tr("Tip: /rewind riporta la conversazione a un punto precedente.", "Tip: /rewind takes the conversation back to an earlier point."),
    tr("Tip: clicca su Show details per i dettagli dei comandi.", "Tip: click Show details for command details."),
    tr("Tip: /model permette di cambiare modello.", "Tip: /model lets you change models."),
    tr("Tip: /resume riapre le conversazioni recenti.", "Tip: /resume reopens recent conversations."),
    tr("Tip: /help mostra i comandi disponibili.", "Tip: /help shows available commands."),
  ];
  const picked = choose?.(slot, tips.map((label, index) => ({ id: TIP_IDS[index]!, label: label.replace(/\x1b\]8;;[^\x1b]*\x1b\\|\x1b\[[0-9;]*m/g, "") })));
  if (picked === null) return null;
  const index = picked === undefined ? -1 : TIP_IDS.indexOf(picked as typeof TIP_IDS[number]);
  return tips[index >= 0 ? index : slot % tips.length]!;
}


export function renderWaitingTip(tip:string,columns:number,style:(text:string)=>string=text=>text):readonly string[] {
  return wrapStyledLine(tip,Math.max(1,columns-5)).map(row=>style("  └ ")+row.split(/(\x1b\]8;;[^\x1b\x07]*(?:\x1b\\|\x07)|Tip:|\/[\w-]+)/g)
    .map(part=>part.startsWith("\x1b]8;")?part:/^(?:Tip:|\/)/.test(part)?"\x1b[1;38;2;240;119;169m"+part+"\x1b[0m":style(part)).join(""));
}
