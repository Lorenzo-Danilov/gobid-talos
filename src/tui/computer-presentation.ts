import { redactSecrets } from "../core/secrets.js";
import { joinDotted } from "../core/text.js";
import type { ToolCallPart } from "../core/types.js";
import { tr } from "./i18n.js";
import { failureText } from "./tool-failure.js";
import { oneLine, plainText } from "./terminal-text.js";

type Input = Readonly<Record<string, unknown>>;
type Call = Pick<ToolCallPart, "name" | "input">;

const MAX_TARGETS = 4000;
const MAX_LISTED = 40;
const MAX_CHANGES = 12;
const targets = new Map<string, string>();

export const isComputerTool = (name: string): boolean => name.startsWith("computer_");

const record = (value: unknown): Input => value && typeof value === "object" && !Array.isArray(value) ? value as Input : {};
const list = (value: unknown): readonly Input[] => Array.isArray(value) ? value.map(record) : [];
const quoted = (text: string): string => text ? `“${text}”` : "";

function clean(value: unknown, max = 60): string {
  const text = oneLine(plainText(typeof value === "string" || typeof value === "number" ? String(value) : ""))
    .replace(/<segreto:[^>]*>\s*(?:[-·]\s*)?/g, "").trim();
  return text.length <= max ? text : text.slice(0, max - 1).trimEnd() + "…";
}

function controlKind(type: unknown): string {
  switch (type) {
    case "Button": case "SplitButton": return tr("pulsante", "button");
    case "Hyperlink": return tr("collegamento", "link");
    case "Edit": return tr("campo di testo", "text field");
    case "TabItem": return tr("scheda", "tab");
    case "MenuItem": return tr("voce di menu", "menu item");
    case "ListItem": case "DataItem": case "TreeItem": return tr("voce di elenco", "list item");
    case "CheckBox": return tr("casella", "checkbox");
    case "RadioButton": return tr("opzione", "option");
    case "ComboBox": return tr("menu a tendina", "dropdown");
    case "Document": return tr("pagina", "page");
    case "Text": return tr("testo", "text");
    case "Image": return tr("immagine", "image");
    default: return tr("elemento", "element");
  }
}

function controlGroup(type: unknown): string {
  switch (type) {
    case "Button": case "SplitButton": return tr("pulsanti", "buttons");
    case "Hyperlink": return tr("collegamenti", "links");
    case "Edit": return tr("campi di testo", "text fields");
    case "TabItem": return tr("schede", "tabs");
    case "MenuItem": return tr("voci di menu", "menu items");
    case "ListItem": case "DataItem": case "TreeItem": return tr("voci di elenco", "list items");
    case "CheckBox": return tr("caselle", "checkboxes");
    case "RadioButton": return tr("opzioni", "options");
    case "ComboBox": return tr("menu a tendina", "dropdowns");
    case "Text": case "Document": return tr("testi", "texts");
    case "Image": return tr("immagini", "images");
    default: return tr("altri elementi", "other elements");
  }
}

function controlName(type: unknown, name: unknown): string {
  return quoted(clean(name, 48)) || controlKind(type);
}

function unescaped(text: string): string {
  try { return String(JSON.parse(`"${text}"`)); } catch { return text; }
}

const TARGET = /"targetId":"([^"]+)"((?:,"(?:type|name)":"(?:[^"\\]|\\.)*"){1,2})/g;

export function rememberComputerTargets(output: string): void {
  if (!output.includes('"targetId"')) return;
  for (const match of output.matchAll(TARGET)) {
    const type = /"type":"([^"]*)"/.exec(match[2]!)?.[1];
    const name = /"name":"((?:[^"\\]|\\.)*)"/.exec(match[2]!)?.[1] ?? "";
    targets.delete(match[1]!);
    targets.set(match[1]!, controlName(type, redactSecrets(unescaped(name))));
    if (targets.size > MAX_TARGETS) targets.delete(targets.keys().next().value!);
  }
}

function targetName(id: unknown): string {
  return typeof id === "string" && id ? targets.get(id) ?? tr("un elemento della finestra", "an element in the window") : "";
}

const MODIFIERS = new Set(["CTRL", "CONTROL", "SHIFT", "ALT", "WIN", "META", "CMD", "SUPER"]);

export function keyName(key: string): string {
  const upper = key.trim().toUpperCase();
  switch (upper) {
    case "CTRL": case "CONTROL": return tr("Ctrl", "Ctrl");
    case "SHIFT": return tr("Maiusc", "Shift");
    case "WIN": case "META": case "CMD": case "SUPER": return "Win";
    case "ENTER": case "RETURN": return tr("Invio", "Enter");
    case "ESC": case "ESCAPE": return "Esc";
    case "SPACE": return tr("Spazio", "Space");
    case "DELETE": case "DEL": return tr("Canc", "Delete");
    case "BACKSPACE": return "Backspace";
    case "UP": return "↑";
    case "DOWN": return "↓";
    case "LEFT": return "←";
    case "RIGHT": return "→";
    case "PAGEUP": case "PGUP": return tr("Pag su", "Page Up");
    case "PAGEDOWN": case "PGDN": return tr("Pag giù", "Page Down");
    default: return upper.length <= 3 ? upper : upper.charAt(0) + upper.slice(1).toLowerCase();
  }
}

function keysText(value: unknown): string {
  const keys = (Array.isArray(value) ? value : typeof value === "string" ? [value] : []).map(String).filter(key => key.trim());
  const chord = keys.length > 1 && MODIFIERS.has(keys[0]!.trim().toUpperCase());
  return clean(keys.map(key => key.split(/\+(?=.)/).map(keyName).join("+")).join(chord ? "+" : ", "), 48);
}

function seconds(value: unknown): string {
  const tenths = typeof value === "number" && value > 0 ? Math.max(1, Math.round(value / 100)) : 0;
  if (!tenths) return "";
  const whole = Math.floor(tenths / 10), tenth = tenths % 10;
  return tenth ? tr("{whole},{tenth} s", "{whole}.{tenth} s", { whole, tenth }) : tr("{whole} s", "{whole} s", { whole });
}

function typedText(input: Input): string {
  const secret = clean(input["vault_secret"], 32);
  if (secret || input["vault_text"]) return joinWords(tr("un valore protetto", "a protected value"), secret);
  return quoted(clean(redactSecrets(String(input["text"] ?? "")), 48));
}

const joinWords = (...parts: readonly string[]): string => parts.filter(Boolean).join(" ");
const into = (place: string): string => place ? tr("in {place}", "into {place}", { place }) : "";

export function computerLabel(name: string): string | null {
  switch (name) {
    case "computer_status": return tr("Controlla", "Check");
    case "computer_processes": return tr("Cerca", "Find");
    case "computer_launch": case "computer_open_path": return tr("Apre", "Open");
    case "computer_attach": return tr("Passa", "Switch");
    case "computer_detach": return tr("Lascia", "Leave");
    case "computer_snapshot": case "computer_screenshot": return tr("Guarda", "View");
    case "computer_inspect": return tr("Legge", "Scan");
    case "computer_activate": case "computer_click": return tr("Clicca", "Click");
    case "computer_fill": case "computer_type": return tr("Scrive", "Write");
    case "computer_key": return tr("Preme", "Press");
    case "computer_scroll": return tr("Scorre", "Scroll");
    case "computer_drag": return tr("Trascina", "Drag");
    case "computer_wait": return tr("Attende", "Wait");
    case "computer_window_place": return tr("Sposta", "Move");
    case "computer_volume": return tr("Volume", "Volume");
    case "computer_batch": case "computer_control": return tr("Esegue", "Run");
    default: return isComputerTool(name) ? tr("Computer", "Computer") : null;
  }
}

function clickText(input: Input): string {
  const clicks = Number(input["clicks"] ?? 1);
  return joinDotted([targetName(input["target_id"]) || tr("un punto dello schermo", "a point on the screen"),
    clicks === 2 ? tr("doppio clic", "double click") : clicks > 2 ? tr("triplo clic", "triple click") : "",
    input["button"] === "right" ? tr("tasto destro", "right button") : ""]);
}

function scrollText(input: Input): string {
  const direction = input["direction"] ?? (typeof input["amount"] === "number" && input["amount"] > 0 && !input["direction"] ? "up" : "down");
  const way = direction === "up" ? tr("verso l'alto", "up") : direction === "left" ? tr("a sinistra", "left")
    : direction === "right" ? tr("a destra", "right") : tr("verso il basso", "down");
  return joinWords(way, input["target_id"] ? into(targetName(input["target_id"])) : "");
}

function waitText(input: Input): string {
  const awaited = quoted(clean(input["for_text"] ?? input["for_title"], 40));
  if (!awaited) return seconds(input["ms"] ?? input["delay_ms"]) || tr("un momento", "a moment");
  return input["absent"] === true ? tr("che sparisca {name}", "until {name} is gone", { name: awaited })
    : tr("che compaia {name}", "until {name} appears", { name: awaited });
}

function steps(input: Input): readonly string[] {
  const fields = Object.keys(record(input["vault_fill"])).map(id => joinWords(tr("Scrive", "Write"), tr("un valore protetto", "a protected value"), into(targetName(id))));
  return [...fields, ...list(input["steps"]).map(step => {
    const name = "computer_" + String(step["action"] ?? "");
    return joinWords(computerLabel(name) ?? "", computerArg({ name, input: step }) ?? "");
  })];
}

function batchText(input: Input): string {
  const all = steps(input);
  if (!all.length) return tr("comandi dal vivo", "live commands");
  const lower = (text: string): string => text.charAt(0).toLowerCase() + text.slice(1);
  const wait = tr("Attende", "Wait") + " ";
  const meaningful = all.filter(step => !step.startsWith(wait));
  const counts = new Map<string, number>();
  for (const step of meaningful.length ? meaningful : all) counts.set(step, (counts.get(step) ?? 0) + 1);
  const text = [...counts].map(([step, count]) => lower(step) + (count > 1 ? ` ×${count}` : "")).join(", ");
  return all.length === 1 ? tr("1 passaggio: {steps}", "1 step: {steps}", { steps: text }) : tr("{count} passaggi: {steps}", "{count} steps: {steps}", { count: all.length, steps: text });
}

function placementText(input: Input): string {
  const windows = Array.isArray(input["windows"]) && input["windows"].length ? list(input["windows"]) : [input];
  return windows.map(row => clean(row["app"], 30) || tr("una finestra", "a window")).join(", ");
}

function volumeText(input: Input): string {
  switch (input["action"]) {
    case "mute": return tr("disattiva l'audio", "mute");
    case "unmute": return tr("riattiva l'audio", "unmute");
    case "toggle": return tr("attiva o disattiva l'audio", "toggle mute");
    case "set": return tr("al {level}%", "to {level}%", { level: clean(input["level"], 5) });
    default: return tr("attuale", "current");
  }
}

export function computerArg(call: Call): string | null {
  const input = call.input, target = targetName(input["target_id"]);
  switch (call.name) {
    case "computer_status": return tr("se il computer è utilizzabile", "whether the computer can be used");
    case "computer_processes": return input["query"] ? tr("la finestra {name}", "the window {name}", { name: quoted(clean(input["query"], 48)) }) : tr("le finestre aperte", "open windows");
    case "computer_launch": return clean(input["app"], 48);
    case "computer_open_path": return tr("la cartella {name}", "the folder {name}", { name: clean(input["path"], 70) });
    case "computer_attach": {
      const name = clean(input["title"] ?? input["process_name"], 48);
      return name ? tr("alla finestra {name}", "to the window {name}", { name: quoted(name) }) : tr("alla finestra scelta", "to the chosen window");
    }
    case "computer_detach": return tr("la finestra", "the window");
    case "computer_snapshot": case "computer_screenshot": return input["display"] ? tr("lo schermo intero", "the whole screen") : tr("la finestra", "the window");
    case "computer_inspect": {
      const kinds = [...new Set((Array.isArray(input["types"]) ? input["types"] : []).map(controlGroup))].join(", ");
      return joinWords(kinds || tr("cosa c'è nella finestra", "what is in the window"), input["query"] ? tr("con {name}", "matching {name}", { name: quoted(clean(input["query"], 40)) }) : "");
    }
    case "computer_activate": case "computer_click": return clickText(input);
    case "computer_fill": case "computer_type":
      return joinDotted([joinWords(typedText(input), into(target)), input["submit"] === true ? tr("e invia", "and submit") : ""]);
    case "computer_key": {
      const repeat = Number(input["repeat"] ?? 1);
      return joinWords(keysText(input["keys"]) || tr("un tasto", "a key"), repeat > 1 ? `×${repeat}` : "");
    }
    case "computer_scroll": return scrollText(input);
    case "computer_drag": return joinWords(targetName(input["from_target_id"]) || tr("un punto dello schermo", "a point on the screen"), input["to_target_id"] ? tr("su {name}", "onto {name}", { name: targetName(input["to_target_id"]) }) : "");
    case "computer_wait": return waitText(input);
    case "computer_window_place": return placementText(input);
    case "computer_volume": return volumeText(input);
    case "computer_batch": return batchText(input);
    case "computer_control": return tr("comandi dal vivo", "live commands");
    default: return isComputerTool(call.name) ? "" : null;
  }
}

export function computerAction(call: Call): string {
  return joinWords(computerLabel(call.name) ?? "", computerArg(call) ?? "");
}

function parsed(output: string): Input {
  try { return record(JSON.parse(output)); } catch {
    const fields = [...output.matchAll(/"(summary|error|code|title|name)":"((?:[^"\\]|\\.)*)"/g)];
    const numbers = [...output.matchAll(/"(targetCount|totalCount|applicationCount|stepCount|completedCount)":(\d+)/g)];
    const first = (key: string): string | undefined => { const hit = fields.find(match => match[1] === key); return hit && unescaped(hit[2]!); };
    return { ...Object.fromEntries(numbers.map(match => [match[1]!, Number(match[2])])),
      ...(first("summary") ? { summary: first("summary") } : {}), ...(first("error") ? { error: first("error") } : {}),
      ...(first("code") ? { code: first("code") } : {}), attached: { title: first("title") },
      verified: output.includes('"verified":true'), verificationRequired: output.includes('"verificationRequired":true') };
  }
}

function windowName(value: Input): string {
  const attached = record(value["attached"]);
  return clean(attached["title"], 60) || clean(attached["applicationName"] ?? attached["process"], 40);
}

function problem(value: Input, output: string): string {
  const failed = list(value["steps"]).find(step => step["ok"] === false);
  if (failed) return tr("fermo al passaggio {n}: {why}", "stopped at step {n}: {why}", { n: clean(failed["index"]) || "1", why: clean(failed["error"], 120) || tr("non riuscito", "it did not work") });
  if (value["code"] === "NO_WINDOW") return tr("nessuna finestra da controllare", "no window to control");
  const text = value["error"] ?? value["summary"] ?? (output.startsWith("{") ? "" : failureText(output));
  return clean(text, 160).replace(/\bcomputer_\w+:?\s*/g, "") || tr("non riuscito", "it did not work");
}

export function computerSummary(call: Call | undefined, output: string, failed = false): string | null {
  if (!call || !isComputerTool(call.name)) return null;
  const text = output.trim(), value = parsed(text);
  if (failed || value["ok"] === false) return problem(value, text);
  const count = (key: string): number | undefined => typeof value[key] === "number" ? value[key] as number : undefined;
  switch (call.name) {
    case "computer_status": return value["windowsDesktopControl"] === false || value["availableSession"] === false ? tr("non disponibile", "not available") : tr("pronto", "ready");
    case "computer_processes": {
      const apps = count("applicationCount") ?? 0;
      return !apps ? tr("nessuna trovata", "none found") : apps === 1 ? tr("1 app trovata", "1 app found") : tr("{count} app trovate", "{count} apps found", { count: apps });
    }
    case "computer_inspect": {
      const found = count("targetCount") ?? 0;
      return !found ? tr("niente trovato", "nothing found") : found === 1 ? tr("1 elemento", "1 element") : tr("{count} elementi", "{count} elements", { count: found });
    }
    case "computer_launch": case "computer_attach": case "computer_snapshot": case "computer_screenshot":
      return windowName(value) || tr("fatto", "done");
    case "computer_volume": case "computer_window_place": case "computer_wait": case "computer_open_path": case "computer_detach":
      return tr("fatto", "done");
    default: return value["verificationRequired"] === true ? tr("fatto, effetto da controllare", "done, effect to be checked") : tr("fatto", "done");
  }
}

function changeRow(change: Input): string {
  const name = controlName(change["type"], change["name"]);
  const text = change["change"] === "appeared" ? tr("comparso {name}", "{name} appeared", { name })
    : change["change"] === "disappeared" || change["change"] === "removed" ? tr("sparito {name}", "{name} is gone", { name }) : tr("cambiato {name}", "{name} changed", { name });
  const value = clean(change["value"], 60);
  return "  " + text + (value ? ": " + value : "");
}

function more(total: number, shown: number): readonly string[] {
  return total > shown ? ["  " + tr("… e altri {count}", "… and {count} more", { count: total - shown })] : [];
}

export function computerDetails(call: Call, output: string | undefined, failed = false): string | null {
  if (!isComputerTool(call.name)) return null;
  if (!output?.trim()) return "";
  const value = parsed(output.trim()), window = windowName(value), summary = computerSummary(call, output, failed) ?? "";
  const planned = call.name === "computer_batch" ? steps(call.input) : [];
  const outcomes = new Map(list(value["steps"]).map(step => [Number(step["index"]), step]));
  const stepRows = planned.map((text, index) => {
    const outcome = outcomes.get(index + 1);
    const why = outcome?.["ok"] === false ? clean(outcome["error"], 120) : "";
    return `  ${outcome ? outcome["ok"] === false ? "×" : "✓" : "·"} ${text}${why ? ": " + why : ""}`;
  });
  const found = list(value["targets"]), changes = list(value["changes"]);
  return [
    summary,
    ...(window && window !== summary ? [tr("Finestra: {name}", "Window: {name}", { name: window })] : []),
    ...(stepRows.length ? [tr("Passaggi", "Steps"), ...stepRows] : []),
    ...(found.length ? [tr("Trovati", "Found"), ...found.slice(0, MAX_LISTED).map(row => {
      const name = quoted(clean(row["name"], 70));
      return "  " + joinWords(controlKind(row["type"]), name);
    }), ...more(found.length, MAX_LISTED)] : []),
    ...(changes.length ? [tr("Cosa è cambiato", "What changed"), ...changes.slice(0, MAX_CHANGES).map(changeRow),
      ...more(Math.max(changes.length, Number(value["changeCount"]) || 0), MAX_CHANGES)] : []),
  ].join("\n");
}
