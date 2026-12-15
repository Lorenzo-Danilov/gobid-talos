import type { TuiTheme } from "./branding.js";
import type { UsageBlock } from "./usage-content.js";
import { formatTokenCount } from "./cost-tracker.js";
import { fitLine, terminalWidth } from "./terminal-text.js";
import { usageDay, type UsageHistory } from "./usage-history.js";
import { getLanguage, tr } from "./i18n.js";

const shades = ["59;65;76", "79;91;87", "106;132;110", "153;169;122", "211;201;145"];
const shadeInk = (index: number, text: string) => `\x1b[38;2;${shades[index]}m${text}\x1b[39m`;
function compactCount(value: number): string {
  return value >= 1e9 ? `${(value / 1e9).toFixed(1)}B` : value >= 1e6 ? `${(value / 1e6).toFixed(1)}M`
    : value >= 1e4 ? `${(value / 1e3).toFixed(1)}k` : formatTokenCount(value);
}
function center(text: string, width: number): string {
  const fitted = fitLine(text, width);
  return " ".repeat(Math.max(0, Math.floor((width - terminalWidth(fitted)) / 2))) + fitted;
}
export function usageStreaks(days: ReadonlyMap<string, number>, now: number): { current: number; longest: number } {
  const dates = [...days].filter(([, tokens]) => tokens > 0).map(([day]) => Date.parse(day)).sort((a, b) => a - b);
  let longest = 0, run = 0, previous = -Infinity;
  for (const date of dates) { run = date - previous === 86400000 ? run + 1 : 1; longest = Math.max(longest, run); previous = date; }
  const cursor = new Date(now); let current = 0;
  if (!(days.get(usageDay(cursor.getTime()))! > 0)) cursor.setDate(cursor.getDate() - 1);
  while ((days.get(usageDay(cursor.getTime())) ?? 0) > 0) { current++; cursor.setDate(cursor.getDate() - 1); }
  return { current, longest };
}
function calendar(history: UsageHistory, width: number, t: TuiTheme, now: number): string[] {
  const weeks = Math.max(1, Math.min(53, Math.floor((width - 4) / 2)));
  const today = new Date(now); today.setHours(0, 0, 0, 0);
  const start = new Date(today); start.setDate(start.getDate() - (weeks - 1) * 7 - (start.getDay() + 6) % 7);
  const rows: string[] = [];
  const maximum = Math.max(1, [...history.days.values()].reduce((max, value) => Math.max(max, value), 0));
  const months = Array.from({ length: weeks }, () => "  ");
  for (let week = 0; week < weeks; week++) {
    const date = new Date(start); date.setDate(start.getDate() + week * 7);
    if (week === 0 || date.getDate() <= 7) {
      const label = date.toLocaleDateString(getLanguage(), { month: "short" }).replace(".", "");
      if (week + 2 <= weeks) {
        months[week] = label.slice(0, 2);
        months[week + 1] = label.slice(2).padEnd(2);
      }
    }
  }
  rows.push(t.dim(tr("Ultime {weeks} settimane · token per giorno", "Last {weeks} weeks · daily tokens", { weeks })));
  rows.push("    " + t.dim(months.join("")));
  const names = getLanguage() === "it" ? ["Lu", "Ma", "Me", "Gi", "Ve", "Sa", "Do"] : ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"];
  for (let day = 0; day < 7; day++) {
    let cells = "";
    for (let week = 0; week < weeks; week++) {
      const date = new Date(start); date.setDate(start.getDate() + week * 7 + day);
      const count = history.days.get(usageDay(date.getTime())) ?? 0;
      const level = !count ? 0 : Math.max(1, Math.min(4, Math.ceil(Math.sqrt(count / maximum) * 4)));
      cells += date > today ? "  " : shadeInk(level, "■ ");
    }
    rows.push(t.dim(names[day]! + "  ") + cells);
  }
  rows.push("", "    " + t.dim(tr("Meno ", "Less ")) + shades.map((_, index) => shadeInk(index, "■ ")).join("") + t.dim(tr(" Più", " More")));
  return rows.map(row => fitLine(row, width));
}

export function usageOverviewBlocks(history: UsageHistory, width: number, t: TuiTheme, loading: boolean, now = Date.now()): UsageBlock[] {
  const contentWidth = Math.min(width, 104);
  const streak = usageStreaks(history.days, now);
  const peak = [...history.days.values()].reduce((max, value) => Math.max(max, value), 0);
  const dayLabel = (value: number) => `${value} ${(value === 1 ? tr("giorno", "day") : tr("giorni", "days"))}`;
  const intro = [center(t.bold("GOBIDGROUP TALOS"), contentWidth),
    center(t.dim(tr("Analitiche dell’archivio locale", "Local archive analytics")), contentWidth), ""];
  const metrics = [
    [compactCount(history.tokens), tr("Token registrati", "Recorded tokens")],
    [compactCount(peak), tr("Picco giornaliero", "Peak daily tokens")],
    [String(history.sessions), tr("Sessioni registrate", "Recorded sessions")],
    [dayLabel(streak.current), tr("Serie attuale", "Current streak")],
    [dayLabel(streak.longest), tr("Serie più lunga", "Longest streak")],
    [String(history.calls), tr("Chiamate registrate", "Recorded calls")],
  ];
  const columns = contentWidth >= 36 ? 2 : 1;
  const cellWidth = Math.floor(contentWidth / columns);
  for (let i = 0; i < metrics.length; i += columns) {
    const pair = metrics.slice(i, i + columns);
    const join = (part: number, paint: (text: string) => string) => pair.map(metric => {
      const text = center(paint(metric[part]!), cellWidth);
      return text + " ".repeat(Math.max(0, cellWidth - terminalWidth(text)));
    }).join("");
    intro.push(join(0, t.bold), join(1, t.muted), "");
  }
  if (loading) intro.push(t.dim(tr("Caricamento progressivo dello storico…", "Loading archive progressively…")));
  if (history.incomplete || history.missing) intro.push(t.yellow(tr("Storico parziale: sono mostrati i consumi noti.", "Partial history: showing known usage.")));
  if (!history.calls && !loading) intro.push(t.dim(tr("Nessun consumo registrato nell’archivio configurato.", "No usage recorded in the configured archive.")));
  const insight = (label: string, value: string) => {
    const left = fitLine(label, Math.max(1, contentWidth - terminalWidth(value) - 2));
    return t.muted(left) + " ".repeat(Math.max(2, contentWidth - terminalWidth(left) - terminalWidth(value))) + t.silver(value);
  };
  const topModel = [...history.models].sort((a, b) => b[1] - a[1])[0];
  const topProvider = [...history.providers].sort((a, b) => b[1] - a[1])[0];
  const insights = [
    insight(tr("Giorni attivi", "Active days"), String([...history.days.values()].filter(tokens => tokens > 0).length)),
    insight(tr("Media token / chiamata", "Average tokens / call"), compactCount(history.calls ? history.tokens / history.calls : 0)),
    insight(tr("Provider più usato", "Most used provider"), topProvider?.[0] ?? "—"),
  ];
  if (topModel) insights.push(insight(tr("Modello più usato", "Most used model"), fitLine(topModel[0].split("/").pop()!, Math.max(8, Math.floor(contentWidth / 2)))));
  return [{ title: "", rows: intro }, { title: tr("Attività dei token", "Token activity"), rows: calendar(history, contentWidth, t, now) },
    { title: tr("Statistiche di utilizzo", "Usage insights"), rows: insights }];
}
