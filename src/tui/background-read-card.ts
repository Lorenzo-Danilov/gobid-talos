import { redactSecrets } from "../core/secrets.js";
import { fitLine, oneLine, plainText } from "./terminal-text.js";
import { tr } from "./i18n.js";

export interface BackgroundReadTask {
  readonly id: string;
  readonly command: string;
  readonly description?: string;
  readonly output: string;
  readonly status: string;
}

export function backgroundReadStatus(status:string):string {
  return status === "running" ? tr("In attesa", "Waiting")
    : tr("Risultato pronto", "Result ready");
}

export function backgroundReadParts(task: BackgroundReadTask, waitingMs: number) {
  const seconds = Math.max(0, Math.floor(waitingMs / 1000));
  const output = redactSecrets(plainText(task.output)).replace(/\r\n?/g, "\n").trimEnd();
  const lines = output ? output.split("\n").filter(line => line.trim()) : [];
  const status = task.status === "running" ? tr("in esecuzione", "running")
    : task.status === "done" ? tr("completato", "completed") : task.status === "failed" ? tr("fallito", "failed") : tr("interrotto", "stopped");
  return { command: oneLine(redactSecrets(task.description || task.command)), meta: `${task.id} · ${status} · ${seconds}s`,
    last: lines.at(-1) ?? "", hidden: Math.max(0, lines.length - 1), target: "talos-process:" + encodeURIComponent(task.id) };
}

export function backgroundReadCard(task: BackgroundReadTask, columns: number, waitingMs: number): readonly string[] {
  const width = Math.max(1, columns - 1);
  const seconds = Math.max(0, Math.floor(waitingMs / 1000));
  const status = task.status === "running" ? tr("in esecuzione", "running")
    : task.status === "done" ? tr("completato", "completed") : task.status === "failed" ? tr("fallito", "failed") : tr("interrotto", "stopped");
  const output = redactSecrets(plainText(task.output)).replace(/\r\n?/g, "\n").trimEnd();
  const rows = output ? output.split("\n").slice(-4) : [task.status === "running"
    ? tr("Nessun output disponibile; il comando è ancora in esecuzione.", "No output available; the command is still running.")
    : tr("Il comando non ha prodotto output.", "The command produced no output.")];
  const title = task.status === "running"
    ? columns < 50 ? tr("In esecuzione", "Running") : tr("Comando in esecuzione", "Command running")
    : columns < 50 ? tr("Risultato", "Result") : tr("Risultato del comando", "Command result");
  const target = "talos-process:" + encodeURIComponent(task.id);
  return ["", fitLine(`  ${task.id} · ` + title + `${task.status === "running" ? "" : " · " + status} · ${seconds}s`, width),
    fitLine("  " + oneLine(redactSecrets(task.description || task.command)), width),
    ...rows.map(row => fitLine("   │ " + oneLine(row), width)),
    fitLine("  \x1b]8;;" + target + "\x1b\\[ " + tr("Mostra output completo", "Show full output") + " ]\x1b]8;;\x1b\\", width)];
}
