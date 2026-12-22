import { getLanguage, tr } from "./i18n.js";
import { oneLine } from "./terminal-text.js";
import { joinDotted } from "../core/text.js";

type Input = Readonly<Record<string, unknown>>;

function clipWorkflowText(value: unknown, max: number): string {
  const text = oneLine(typeof value === "string" ? value : "").replace(/[\u0000-\u001f\u007f-\u009f]/g, "").trim();
  return text.length <= max ? text : text.slice(0, max - 1) + "…";
}

function stepCount(input: Input): number {
  const workflow = input["workflow"];
  const steps = workflow && typeof workflow === "object" ? (workflow as Input)["steps"] : undefined;
  return Array.isArray(steps) ? steps.length : 0;
}

function nameOf(input: Input): string {
  const workflow = input["workflow"];
  return clipWorkflowText(input["name"], 40) || clipWorkflowText(workflow && typeof workflow === "object" ? (workflow as Input)["name"] : "", 40);
}

function inputsText(input: Input): string {
  const inputs = input["inputs"];
  if (!inputs || typeof inputs !== "object" || Array.isArray(inputs)) return "";
  return clipWorkflowText(Object.entries(inputs as Input).map(([key, value]) => `${key}=${String(value)}`).join(", "), 50);
}

function secondsLabel(total: number): string {
  return total < 60 ? `${total.toFixed(1).replace(".", getLanguage() === "en" ? "." : ",")} s` : `${Math.floor(total / 60)} min ${Math.round(total % 60)} s`;
}

export function isWorkflowCheck(tool: string | undefined, input: Input | undefined): boolean {
  return tool === "workflow" && ["runs", "list", "show"].includes(String(input?.["action"]));
}

export function workflowToolArg(input: Input): string {
  const name = nameOf(input), steps = stepCount(input);
  const count = steps ? tr("{count} passi", "{count} steps", { count: steps }) : "";
  switch (input["action"]) {
    case "list": return tr("elenco dei workflow", "list workflows");
    case "create": return joinDotted([tr("crea {name}", "create {name}", { name }), count]);
    case "update": return joinDotted([tr("aggiorna {name}", "update {name}", { name }), count]);
    case "show": return tr("mostra {name}", "show {name}", { name });
    case "delete": return tr("elimina {name}", "delete {name}", { name });
    case "run": return joinDotted([tr("avvia {name}", "start {name}", { name }), inputsText(input), input["background"] === false ? tr("attende la fine", "waits for the end") : ""]);
    case "resume": return tr("riprende {id}", "resume {id}", { id: clipWorkflowText(input["run_id"], 8) });
    case "runs": return name ? tr("esiti di {name}", "results of {name}", { name }) : input["run_id"] ? tr("controlla l'avanzamento", "check progress") : tr("esecuzioni recenti", "recent runs");
    case "stop": return tr("ferma {id}", "stop {id}", { id: clipWorkflowText(input["run_id"], 8) });
    default: return name;
  }
}

export function runOutputSummary(output: string): string | null {
  const lines = output.split("\n");
  const head = /^([✓✗■•]) (\S+) · (succeeded|failed|stopped|interrupted|running) · /.exec(lines[0] ?? "");
  if (!head) return null;
  const steps = lines.map(line => /^  ([✓✗•○–■]) (.+?) \((\w+)(?: · (.*))?\)$/.exec(line)).filter((match): match is RegExpExecArray => match !== null);
  const done = steps.filter(step => step[3] === "succeeded").length, failed = steps.find(step => step[3] === "failed");
  const duration = steps.reduce((sum, step) => sum + Number(/(\d+(?:\.\d+)?) s\b/.exec(step[4] ?? "")?.[1] ?? 0), 0);
  const result = lines.find(line => line.startsWith("  risultato: "))?.slice(13).replace(/^(?:succeeded|failed|stopped|interrupted)\s*[·:—-]\s*/, "") ?? "";
  const state = head[3] === "succeeded" ? tr("✓ riuscito", "✓ succeeded")
    : head[3] === "failed" ? (failed ? tr("✗ fallito al passo {step}", "✗ failed at {step}", { step: clipWorkflowText(failed[2], 30) }) : tr("✗ fallito", "✗ failed"))
    : head[3] === "running" ? tr("in corso", "running") : tr("■ fermato", "■ stopped");
  return joinDotted([state, tr("{done}/{total} passi", "{done}/{total} steps", { done, total: steps.length }), duration ? secondsLabel(duration) : "", clipWorkflowText(result, 60)]);
}

export function workflowToolSummary(input: Input, output: string): string | null {
  const text = output.trim();
  const saved = /^(Creato|Aggiornato) il workflow (\S+) \((\d+) passi\)/.exec(text);
  if (saved) return joinDotted([saved[1] === "Creato" ? tr("Salvato", "Saved") : tr("Aggiornato", "Updated"), tr("{count} passi", "{count} steps", { count: Number(saved[3]) }), tr("apri con /workflow", "open with /workflow")]);
  if (/^Workflow \S+ eliminato/.test(text)) return tr("Eliminato", "Deleted");
  if (/^Workflow \S+ in arresto/.test(text)) return tr("Arresto in corso", "Stopping");
  const run = runOutputSummary(text);
  if (run) return run;
  if (input["action"] === "run") {
    try {
      const started = JSON.parse(text) as Input;
      if (typeof started["run_id"] === "string") return joinDotted([tr("Avviato in background", "Started in background"), typeof started["steps"] === "number" ? tr("{count} passi", "{count} steps", { count: started["steps"] }) : ""]);
    } catch { }
  }
  if (input["action"] === "list") {
    try {
      const items = JSON.parse(text) as unknown;
      if (Array.isArray(items)) return items.length ? tr("{count} workflow", "{count} workflows", { count: items.length }) : tr("Nessun workflow", "No workflows");
    } catch { }
  }
  return null;
}
