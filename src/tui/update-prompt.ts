import { createInterface, emitKeypressEvents } from "node:readline";
import { stdin, stdout } from "node:process";
import type { Readable, Writable } from "node:stream";
import { TALOS_RELEASES_URL, TALOS_UPDATE_BRANCH, type TalosUpdate } from "../core/update-check.js";
import type { InstallMethod } from "../core/update-policy.js";
import { padLine, terminalWidth } from "./terminal-text.js";
import { tr } from "./i18n.js";
import { screenReaderWanted } from "./screen-reader-env.js";

export type UpdateChoice = "skip" | "update" | "dismiss" | "cancel";

export interface UpdatePaint {
  readonly accent: (text: string) => string;
  readonly bold: (text: string) => string;
  readonly muted: (text: string) => string;
  readonly green: (text: string) => string;
  readonly red: (text: string) => string;
}

const plainStyle = (text: string): string => text;
export const PLAIN_PAINT: UpdatePaint = { accent: plainStyle, bold: plainStyle, muted: plainStyle, green: plainStyle, red: plainStyle };
export const COLOR_PAINT: UpdatePaint = {
  accent: text => `\x1b[38;2;254;196;66m${text}\x1b[39m`,
  bold: text => `\x1b[1m${text}\x1b[22m`,
  muted: text => `\x1b[2m${text}\x1b[22m`,
  green: text => `\x1b[32m${text}\x1b[39m`,
  red: text => `\x1b[31m${text}\x1b[39m`,
};

export function updatePaint(output: Writable, env: NodeJS.ProcessEnv = process.env): UpdatePaint {
  return (output as { isTTY?: boolean }).isTTY && !env.NO_COLOR ? COLOR_PAINT : PLAIN_PAINT;
}

export function installLabel(method: InstallMethod): string {
  switch (method) {
    case "git": return tr("checkout git · ramo {branch}", "git checkout · {branch} branch", { branch: TALOS_UPDATE_BRANCH });
    case "package": return tr("pacchetto npm firmato", "signed npm package");
    case "native": return tr("eseguibile nativo", "native executable");
    case "unknown": return tr("non riconosciuta", "not recognized");
  }
}

export function releaseNotesUrl(update: TalosUpdate): string {
  return `${TALOS_RELEASES_URL}/tag/${encodeURIComponent(update.tag)}`;
}

export function updateCard(update: TalosUpdate, method: InstallMethod, columns: number, paint: UpdatePaint = PLAIN_PAINT): readonly string[] {
  const rows = [
    paint.accent("↑ ") + paint.bold(tr("Aggiornamento di Talos disponibile", "Talos update available")),
    "",
    paint.muted(update.currentVersion) + " → " + paint.bold(paint.accent(update.version)),
    "",
    paint.muted(tr("Installazione", "Install") + "  ") + installLabel(method),
  ];
  const inner = Math.max(20, Math.min(Math.max(20, columns - 8), Math.max(...rows.map(terminalWidth))));
  const border = (text: string): string => paint.muted(text);
  return [
    "  " + border("╭" + "─".repeat(inner + 4) + "╮"),
    ...rows.map(row => "  " + border("│") + "  " + padLine(row, inner) + "  " + border("│")),
    "  " + border("╰" + "─".repeat(inner + 4) + "╯"),
    "  " + paint.muted(tr("Novità", "What's new") + ": ") + releaseNotesUrl(update),
  ];
}

interface UpdateOption { readonly choice: Exclude<UpdateChoice, "cancel">; readonly label: string; readonly detail: string }

export function updateOptions(update: TalosUpdate): readonly UpdateOption[] {
  return [
    { choice: "skip", label: tr("Salta per ora", "Skip for now"), detail: tr("te lo ricordo al prossimo avvio", "remind me at next startup") },
    { choice: "update", label: tr("Aggiorna subito", "Update now"), detail: tr("installa {version} e riavvia Talos", "install {version} and restart Talos", { version: update.version }) },
    { choice: "dismiss", label: tr("Salta questa versione", "Skip this version"), detail: tr("non chiederlo più per {version}", "don't ask again for {version}", { version: update.version }) },
  ];
}

export function optionLines(update: TalosUpdate, selected: number, paint: UpdatePaint = PLAIN_PAINT): readonly string[] {
  return [
    ...updateOptions(update).map((option, index) => index === selected
      ? "  " + paint.accent("❯ ") + paint.bold(`${index + 1}. ${option.label}`) + "  " + paint.muted(option.detail)
      : `    ${index + 1}. ${option.label}`),
    "",
    "  " + paint.muted(tr("↑↓ scegli · Invio conferma · Esc salta per ora", "↑↓ choose · Enter confirm · Esc skip for now")),
  ];
}

export function updatePromptText(update: TalosUpdate, method: InstallMethod = "git", columns = 80): string {
  return "\n" + updateCard(update, method, columns).join("\n") + "\n\n"
    + updateOptions(update).map((option, index) => `  ${index + 1}. ${option.label}`).join("\n") + "\n\n";
}

interface KeyInput extends Readable {
  readonly isTTY?: boolean;
  setRawMode?(mode: boolean): unknown;
}

interface Key { readonly name?: string; readonly ctrl?: boolean }

export function promptForUpdate(update: TalosUpdate, input: Readable = stdin, output: Writable = stdout, options: {
  readonly method?: InstallMethod;
  readonly paint?: UpdatePaint;
  readonly columns?: number;
} = {}): Promise<UpdateChoice> {
  const keys = input as KeyInput;
  if (!keys.isTTY || typeof keys.setRawMode !== "function" || screenReaderWanted(process.env)) {
    output.write(updatePromptText(update, options.method, options.columns ?? 80));
    return askWithNumbers(update, input, output);
  }
  const paint = options.paint ?? updatePaint(output);
  const columns = options.columns ?? (output as { columns?: number }).columns ?? 80;
  output.write("\n" + updateCard(update, options.method ?? "git", columns, paint).join("\n") + "\n\n");
  return selectWithKeys(update, keys, output, paint);
}

function selectWithKeys(update: TalosUpdate, input: KeyInput, output: Writable, paint: UpdatePaint): Promise<UpdateChoice> {
  const options = updateOptions(update);
  const height = options.length + 2;
  return new Promise(resolve => {
    let selected = 0;
    let settled = false;
    const draw = (first: boolean): void => {
      output.write((first ? "" : `\x1b[${height}A\r\x1b[J`) + optionLines(update, selected, paint).join("\n") + "\n");
    };
    const finish = (choice: UpdateChoice): void => {
      if (settled) return;
      settled = true;
      input.off("keypress", onKey);
      input.off("end", onEnd);
      input.setRawMode?.(false);
      input.pause();
      const chosen = options.find(option => option.choice === choice);
      output.write(`\x1b[${height}A\r\x1b[J` + (chosen ? `  ${paint.green("✓")} ${chosen.label}\n\n` : `  ${paint.muted(tr("Annullato", "Cancelled"))}\n\n`));
      resolve(choice);
    };
    const onEnd = (): void => finish("cancel");
    const onKey = (text: string | undefined, key: Key | undefined): void => {
      if (key?.ctrl && (key.name === "c" || key.name === "d")) return finish("cancel");
      if (key?.name === "return" || key?.name === "enter") return finish(options[selected]!.choice);
      if (key?.name === "escape") return finish("skip");
      const digit = text && /^[1-9]$/.test(text) ? Number(text) - 1 : -1;
      if (digit >= 0 && digit < options.length) return finish(options[digit]!.choice);
      const step = key?.name === "up" || key?.name === "k" ? -1 : key?.name === "down" || key?.name === "j" || key?.name === "tab" ? 1 : 0;
      if (!step) return;
      selected = (selected + step + options.length) % options.length;
      draw(false);
    };
    emitKeypressEvents(input);
    input.setRawMode?.(true);
    input.on("keypress", onKey);
    input.on("end", onEnd);
    input.resume();
    draw(true);
  });
}

function askWithNumbers(update: TalosUpdate, input: Readable, output: Writable): Promise<UpdateChoice> {
  const options = updateOptions(update);
  const rl = createInterface({ input, output });
  return new Promise(resolve => {
    let settled = false;
    const finish = (choice: UpdateChoice): void => {
      if (settled) return;
      settled = true;
      rl.close();
      resolve(choice);
    };
    rl.on("SIGINT", () => { output.write("\n"); finish("cancel"); });
    rl.on("close", () => finish("cancel"));
    const ask = (): void => {
      rl.question(`  ${tr("Scegli", "Choose")} [1-${options.length}] (1): `, answer => {
        const value = answer.trim();
        const index = value ? Number(value) - 1 : 0;
        const option = /^\d+$/.test(value || "1") ? options[index] : undefined;
        if (option) finish(option.choice);
        else {
          output.write(`  ${tr("Inserisci un numero da 1 a {count}.", "Enter a number from 1 to {count}.", { count: options.length })}\n`);
          ask();
        }
      });
    };
    ask();
  });
}
