import { tr } from "./i18n.js";
import { oneLine } from "./terminal-text.js";

interface ModelReply {
  readonly isAnswered?: boolean;
  readonly text?: string;
  readonly model?: string;
  readonly reason?: string;
  readonly truncated?: boolean;
  readonly usage?: { readonly input_tokens?: number; readonly output_tokens?: number };
}

const PAGE_LINE = /^Pagina: (\S+)/;
const REQUEST_MARK = "\n\nRichiesta: ";

function reply(output: string | undefined): ModelReply | null {
  if (!output || output.length > 512_000) return null;
  try {
    const value = JSON.parse(output) as unknown;
    return value && typeof value === "object" && !Array.isArray(value) ? value as ModelReply : null;
  } catch { return null; }
}

function clip(value: string, max: number): string {
  return value.length <= max ? value : value.slice(0, max - 1) + "…";
}

function site(url: string): string {
  try {
    const parsed = new URL(url);
    return parsed.hostname + (parsed.pathname === "/" ? "" : parsed.pathname);
  } catch { return url; }
}

function prompt(input: Readonly<Record<string, unknown>>): string {
  return typeof input["prompt"] === "string" ? input["prompt"] : "";
}

function pageUrl(input: Readonly<Record<string, unknown>>): string | null {
  return PAGE_LINE.exec(prompt(input))?.[1] ?? null;
}

function request(input: Readonly<Record<string, unknown>>): string {
  const text = prompt(input);
  const mark = text.lastIndexOf(REQUEST_MARK);
  return mark >= 0 ? text.slice(mark + REQUEST_MARK.length).trim() : text.trim();
}

export function modelCompleteModel(input: Readonly<Record<string, unknown>>, output?: string): string {
  const answered = reply(output)?.model;
  if (typeof answered === "string" && answered) return answered;
  return typeof input["model"] === "string" && input["model"] ? input["model"] : tr("modello della sessione", "session model");
}

const CONTROL = /[\u0000-\u001f\u007f-\u009f]/g;

function displayText(value: string): string {
  return oneLine(value).replace(CONTROL, "");
}

export function modelCompleteArg(input: Readonly<Record<string, unknown>>, output?: string): string {
  const url = pageUrl(input);
  const subject = displayText(url ? site(url) : request(input));
  return clip(displayText(modelCompleteModel(input, output)) + (subject ? " · " + subject : ""), 100);
}

export function modelCompleteAnswer(output: string | undefined, isError: boolean): string {
  const value = reply(output);
  if (isError || !value) return output ?? "";
  if (value.isAnswered && typeof value.text === "string" && value.text.trim()) return value.text.trim();
  return tr("Nessuna risposta dal modello ({reason})", "No answer from the model ({reason})", { reason: value.reason ?? tr("vuota", "empty") });
}

export function modelCompleteDetails(input: Readonly<Record<string, unknown>>, output: string | undefined, isError: boolean): string {
  const value = reply(output);
  const url = pageUrl(input);
  const rows = [tr("Modello: {model}", "Model: {model}", { model: modelCompleteModel(input, output) })];
  if (url) rows.push(tr("Pagina: {url}", "Page: {url}", { url }));
  const asked = request(input);
  if (asked) rows.push(tr("Richiesta: {request}", "Request: {request}", { request: asked }));
  const usage = value?.usage;
  if (usage && (typeof usage.input_tokens === "number" || typeof usage.output_tokens === "number")) {
    rows.push(tr("Token: {input} in · {output} out", "Tokens: {input} in · {output} out",
      { input: String(usage.input_tokens ?? 0), output: String(usage.output_tokens ?? 0) }));
  }
  if (value?.truncated) rows.push(tr("Risposta troncata", "Answer truncated"));
  if (output === undefined || output === "") return rows.join("\n");
  return [...rows, "", tr("Risposta:", "Answer:"), modelCompleteAnswer(output, isError)].join("\n");
}
