import type { SleepSpan } from "./sleep-watch.js";
import type { Message } from "./types.js";

const LISTED_SPANS = 5;
const pad = (value: number): string => String(value).padStart(2, "0");
const clock = (date: Date): string => `${pad(date.getHours())}:${pad(date.getMinutes())}`;
const day = (date: Date): string => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;

export function sleepLength(ms: number): string {
  const minutes = Math.max(1, Math.round(ms / 60_000)), hours = Math.floor(minutes / 60), rest = minutes % 60;
  return hours ? `${hours} h${rest ? ` ${rest} min` : ""}` : `${minutes} min`;
}

function spanLine({ from, to }: SleepSpan): string {
  const start = new Date(from), end = new Date(to), sameDay = day(start) === day(end);
  return `@sospensione[${day(start)} ${clock(start)}]: computer sospeso per circa ${sleepLength(to - from)}, ripreso alle ${clock(end)}${sameDay ? "" : ` del ${day(end)}`}`;
}

export function sleepContext(spans: readonly SleepSpan[]): string {
  if (!spans.length) return "";
  const total = spans.reduce((sum, span) => sum + span.to - span.from, 0);
  return [
    "[TALOS_SLEEP]",
    ...spans.slice(-LISTED_SPANS).map(spanLine),
    ...(spans.length > 1 ? [`@sospensione[totale]: ${spans.length} sospensioni in questa conversazione, circa ${sleepLength(total)}`] : []),
    "Durante la sospensione nessun lavoro e' avanzato: non contarla nella durata di comandi e attese.",
    "Connessioni, accessi e server avviati prima possono essere caduti: controllali solo quando ti servono. Prosegui da dove eri, senza ripetere azioni gia' concluse.",
  ].join("\n");
}

export const sleepContinuation = (): Message => ({
  role: "user", origin: { kind: "system" }, isMeta: true, visibility: "hidden",
  content: [{ type: "text", text: "Il computer si e' sospeso mentre rispondevi e la risposta si e' interrotta. "
    + "Continua ESATTAMENTE da dove ti sei fermato, senza ripetere quanto gia' scritto e senza preamboli." }],
});
