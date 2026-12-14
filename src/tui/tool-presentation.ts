import type { ToolCallPart } from "../core/types.js";
import { tr } from "./i18n.js";
import { oneLine } from "./terminal-text.js";
import { modelCompleteArg } from "./model-complete-presentation.js";
import { readableToolArg, readableToolLabel } from "./readable-tool-presentation.js";

function truncate(value: string, max: number): string {
  if (value.length <= max) return value;
  if (max <= 1) return value.slice(0, max);
  return `${value.slice(0, max - 1)}…`;
}

function compactArgs(input: Readonly<Record<string, unknown>>): string {
  const value = JSON.stringify(input);
  return value.length > 80 ? value.slice(0, 77) + "..." : value;
}

function gobidgroupArg(call: ToolCallPart): string | null {
  const input = call.input;
  const castle = typeof input["castle"] === "string" && input["castle"] && input["castle"] !== "master"
    ? ` @${input["castle"]}` : "";
  switch (call.name) {
    case "gobidgroup_mark": {
      const task = String(input["task"] ?? "");
      const status = String(input["status"] ?? "completed");
      return truncate(`${task} → ${status}${castle}`, 56);
    }
    case "gobidgroup_plan": {
      const tasks = Array.isArray(input["tasks"]) ? input["tasks"].length : 0;
      const title = typeof input["title"] === "string" ? input["title"] : "";
      const count = tr("{count} attività", "{count} tasks", { count: tasks });
      return truncate(title ? `${title} · ${count}${castle}` : `${count}${castle}`, 60);
    }
    case "gobidgroup_addtasks": {
      const tasks = Array.isArray(input["tasks"]) ? input["tasks"].length : 0;
      return truncate("+" + tr("{count} attività", "{count} tasks", { count: tasks }) + castle, 56);
    }
    case "gobidgroup_note": {
      const task = typeof input["task"] === "string" && input["task"] ? `${input["task"]}: ` : "";
      return truncate(`${task}${String(input["text"] ?? input["note"] ?? "")}`, 56);
    }
    case "gobidgroup_skill": {
      const task = typeof input["task"] === "string" && input["task"] ? `${input["task"]}: ` : "";
      const skills = Array.isArray(input["skills"])
        ? input["skills"].join(", ") : String(input["skills"] ?? input["skill"] ?? "");
      return truncate(`${task}${skills}`, 56);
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
  const labels: Record<string, string> = {
    vault_list: "Vault", vault_request: tr("Segreto privato", "Private secret"),
    resolve: tr("Strumenti", "Tools"), read_file: "Read", write_file: "Write", edit_file: "Update", list_dir: "List",
    bash: "Bash", bash_output: tr("Processo in background", "Background process"),
    process_stop: tr("Interrompi shell", "Stop shell"), process_monitor: tr("Monitor shell", "Shell monitor"), web_fetch: "Fetch", model_complete: tr("Modello", "Model"), ask_user: "Ask",
    wait: "Wait", tool_search: "ToolSearch", tool_invoke: "Invoke", skill_search: "SkillSearch",
    skill_load: "SkillLoad", output_page: tr("Output salvato", "Saved output"), kingdoms_warm: tr("Collaboratori", "Collaborators"),
    kingdom_send: "Send", kingdom_inbox: "Inbox", kingdom_wait: "WaitMsg", glob: "Search",
    grep: "Search", recall: "Recall", image_generate: "Image",
    gobidgroup_plan: tr("Lista attività", "Task list"), gobidgroup_mark: tr("Stato attività", "Task status"),
    gobidgroup_note: "Note", gobidgroup_skill: "Skill",
    gobidgroup_addtasks: tr("Aggiungi attività", "Add tasks"),
    gobidgroup_addrooms: tr("Aggiungi attività", "Add tasks"),
    gobidgroup_status: tr("Lista attività", "Task list"),
    memory_save: tr("Memoria salvata", "Memory saved"), memory_read: tr("Memoria letta", "Memory read"), memory_delete: tr("Memoria eliminata", "Memory deleted"),
  };
  return labels[name] ?? name;
}

const thousands = (value: number): string => String(Math.round(value)).replace(/\B(?=(\d{3})+(?!\d))/g, tr(".", ","));

function outputPageArg(input: Readonly<Record<string, unknown>>): string {
  const id = String(input["id"] ?? "");
  const number = (key: string): number | undefined => typeof input[key] === "number" && Number.isFinite(input[key]) ? input[key] as number : undefined;
  const offset = number("offset"), limit = number("limit"), page = number("page");
  const query = typeof input["query"] === "string" ? oneLine(input["query"]) : "";
  const parts = [id];
  if (input["format"] === "structured") parts.push(tr("dati strutturati", "structured data"));
  else if (input["format"] === "metadata") parts.push(tr("dimensione e impronta", "size and hash"));
  if (query) parts.push(tr("cerca “{q}”", "search “{q}”", { q: truncate(query, 40) }));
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
    return truncate(oneLine(String(call.input["query"] ?? "")), 80);
  }
  if (call.name === "web_fetch") {
    const url = String(call.input["url"] ?? "");
    try {
      const parsed = new URL(url);
      return truncate(parsed.hostname + (parsed.pathname === "/" ? "" : parsed.pathname), 80);
    } catch { return truncate(oneLine(url), 80); }
  }
  if (call.name === "model_complete") return modelCompleteArg(call.input);
  if (call.name === "memory_save" || call.name === "memory_delete" || call.name === "memory_read") return truncate(oneLine(String(call.input["title"] ?? call.input["name"] ?? call.input["query"] ?? "")), 80);
  const readable = readableToolArg(call);
  if (readable !== null) return readable;
  if (call.name === "run_program") {
    const code = String(call.input["code"] ?? "");
    return tr("JavaScript · {count} righe", "JavaScript · {count} lines", { count: code.split("\n").length });
  }
  if (call.name === "tool_invoke") {
    const inner = String(call.input["name"] ?? "");
    const args = call.input["args"] && typeof call.input["args"] === "object"
      ? compactArgs(call.input["args"] as Record<string, unknown>) : "";
    return truncate(`${inner}${args && args !== "{}" ? ` ${args}` : ""}`, 56);
  }
  if (call.name === "output_page") return outputPageArg(call.input);
  if (call.name === "tool_search" || call.name === "skill_search") return truncate(String(call.input["query"] ?? ""), 50);
  if (call.name === "skill_load") return String(call.input["name"] ?? "");
  if (call.name === "grep" || call.name === "glob") return truncate(oneLine(String(call.input["pattern"] ?? ""))
    + (typeof path === "string" && path ? ` in ${oneLine(path)}` : ""), 90);
  if (call.name === "wait") {
    const until = call.input["until"];
    return typeof until === "string" && until ? `until ${truncate(until, 44)}` : `${call.input["seconds"] ?? 5}s`;
  }
  const danilov = gobidgroupArg(call);
  if (danilov !== null) return danilov;
  if (typeof path === "string" && path) return path;
  if (call.name === "bash") return truncate(oneLine(String(call.input["command"] ?? "")), 60);
  return compactArgs(call.input);
}
