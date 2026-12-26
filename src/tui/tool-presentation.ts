import { fileLabel } from "./file-label.js";
import type { ToolCallPart } from "../core/types.js";
import { tr } from "./i18n.js";
import { taskCountLabel } from "./task-labels.js";
import { oneLine, truncateCells } from "./terminal-text.js";
import { modelCompleteArg } from "./model-complete-presentation.js";
import { joinDotted } from "../core/text.js";
import { patchPaths } from "../tools/patch-format.js";
import { fallbackArg, fallbackLabel, wordArg, wordLabel } from "./tool-words.js";
import { readableToolArg, readableToolLabel } from "./readable-tool-presentation.js";

function gobidgroupArg(call: ToolCallPart): string | null {
  const input = call.input;
  const castle = typeof input["castle"] === "string" && input["castle"] && input["castle"] !== "master"
    ? ` @${input["castle"]}` : "";
  switch (call.name) {
    case "gobidgroup_plan": {
      const tasks = Array.isArray(input["tasks"]) ? input["tasks"].length : 0;
      const title = typeof input["title"] === "string" ? input["title"] : "";
      const count = taskCountLabel(tasks);
      return truncateCells(title ? `${title} · ${count}${castle}` : `${count}${castle}`, 60);
    }
    case "gobidgroup_addtasks": {
      const tasks = Array.isArray(input["tasks"]) ? input["tasks"].length : 0;
      return truncateCells("+" + taskCountLabel(tasks) + castle, 56);
    }
    case "gobidgroup_note": {
      const task = typeof input["task"] === "string" && input["task"] ? `${input["task"]}: ` : "";
      return truncateCells(`${task}${String(input["text"] ?? input["note"] ?? "")}`, 56);
    }
    case "gobidgroup_vision": {
      const closed = Array.isArray(input["met"]) ? input["met"].length : 0;
      if (typeof input["goal"] === "string" && input["goal"]) return truncateCells(input["goal"], 60);
      return closed ? tr("Criteri verificati: {count}", "Criteria verified: {count}", { count: closed }) : null;
    }
    case "gobidgroup_skill": {
      const task = typeof input["task"] === "string" && input["task"] ? `${input["task"]}: ` : "";
      const skills = Array.isArray(input["skills"])
        ? input["skills"].join(", ") : String(input["skills"] ?? input["skill"] ?? "");
      return truncateCells(`${task}${skills}`, 56);
    }
    default:
      return null;
  }
}

export function toolLabel(name: string): string {
  if (/(?:^|_)(?:widget_)?read_me$/.test(name)) return tr('Istruzioni visuali', 'Visual instructions');
  if (/(?:^|_)(?:visualize|show_widget)$/.test(name)) return tr('Artifact', 'Artifact');
  const readable = readableToolLabel(name);
  if (readable) return readable;
  const words = wordLabel(name);
  if (words) return words;
  const labels: Record<string, string> = {
    vault_list: "Vault", vault_request: tr("Segreto privato", "Private secret"),
    resolve: tr("Strumenti", "Tools"),     bash: "Bash", bash_output: tr("Processo in background", "Background process"),
    model_complete: tr("Modello", "Model"),
    tool_invoke: tr("Usa lo strumento", "Uses the tool"),
    kingdoms_warm: tr("Collaboratori", "Collaborators"),
    kingdom_send: "Send", kingdom_inbox: "Inbox", kingdom_wait: "WaitMsg",
    gobidgroup_plan: tr("Lista attività", "Task list"),
    gobidgroup_skill: "Skill",
    gobidgroup_addtasks: tr("Aggiungi attività", "Add tasks"),
    gobidgroup_addrooms: tr("Aggiungi attività", "Add tasks"),
    gobidgroup_status: tr("Lista attività", "Task list"),
    memory_save: tr("Memoria salvata", "Memory saved"), memory_read: tr("Memoria letta", "Memory read"), memory_delete: tr("Memoria eliminata", "Memory deleted"),
  };
  return labels[name] ?? fallbackLabel(name);
}

const thousands = (value: number): string => String(Math.round(value)).replace(/\B(?=(\d{3})+(?!\d))/g, tr(".", ","));

function outputPageArg(input: Readonly<Record<string, unknown>>): string {
  const number = (key: string): number | undefined => typeof input[key] === "number" && Number.isFinite(input[key]) ? input[key] as number : undefined;
  const offset = number("offset"), limit = number("limit"), page = number("page");
  const query = typeof input["query"] === "string" ? oneLine(input["query"]) : "";
  const parts: string[] = [];
  if (input["format"] === "structured") parts.push(tr("dati strutturati", "structured data"));
  else if (input["format"] === "metadata") parts.push(tr("dimensione e impronta", "size and hash"));
  if (query) parts.push(tr("cerca “{q}”", "search “{q}”", { q: truncateCells(query, 40) }));
  if (offset !== undefined && !query) parts.push(tr("da carattere {n}", "from character {n}", { n: thousands(offset) }));
  if (limit !== undefined) parts.push(tr("{n} caratteri", "{n} characters", { n: thousands(limit) }));
  if (page !== undefined && offset === undefined && !query) parts.push(tr("pagina {n}", "page {n}", { n: page }));
  if (typeof input["scope"] === "string" && input["scope"]) parts.push(tr("condiviso", "shared"));
  return parts.filter(Boolean).join(" · ");
}

export function toolArg(call: ToolCallPart): string {
  const path = call.input["path"];
  if (call.name === "resolve") {
    const capabilities = call.input["capabilities"];
    return Array.isArray(capabilities) ? capabilities.map(String).join(", ") : "";
  }
  if (call.name === "recall") {
    const references = call.input["references"];
    if (Array.isArray(references)) return tr("{count} riferimenti selezionati", "{count} selected references", { count: references.length });
    return truncateCells(oneLine(String(call.input["query"] ?? "")), 80);
  }
  if (call.name === "web_fetch") {
    const url = String(call.input["url"] ?? "");
    try {
      const parsed = new URL(url);
      return truncateCells(parsed.hostname + (parsed.pathname === "/" ? "" : parsed.pathname), 80);
    } catch { return truncateCells(oneLine(url), 80); }
  }
  if (call.name === "model_complete") return modelCompleteArg(call.input);
  if (call.name === "memory_save" || call.name === "memory_delete" || call.name === "memory_read") return truncateCells(oneLine(String(call.input["title"] ?? call.input["name"] ?? call.input["query"] ?? "")), 80);
  const worded = wordArg(call.name, call.input);
  if (worded !== null) return worded;
  const readable = readableToolArg(call);
  if (readable !== null) return readable;
  if (call.name === "run_program") {
    const code = String(call.input["code"] ?? "");
    return tr("JavaScript · {count} righe", "JavaScript · {count} lines", { count: code.split("\n").length });
  }
  if (call.name === "apply_patch") return truncateCells(patchPaths(String(call.input["input"] ?? "")).map(name => fileLabel(name)).join(", "), 90);
  if (call.name === "tool_invoke") {
    const inner = String(call.input["name"] ?? ""), args = call.input["args"];
    const input = args && typeof args === "object" && !Array.isArray(args) ? args as Record<string, unknown> : {};
    return inner ? truncateCells(joinDotted([toolLabel(inner), toolArg({ ...call, name: inner, input })]), 90) : "";
  }
  if (call.name === "output_page") return outputPageArg(call.input);
  if (call.name === "skill_load") return String(call.input["name"] ?? "");
  const danilov = gobidgroupArg(call);
  if (danilov !== null) return danilov;
  if (typeof path === "string" && path) return fileLabel(path);
  if (call.name === "bash") return truncateCells(oneLine(String(call.input["command"] ?? "")), 60);
  return truncateCells(fallbackArg(call.input), 90);
}
