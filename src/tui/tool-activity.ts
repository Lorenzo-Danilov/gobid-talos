import { tr } from "./i18n.js";
export const COMPACT_ACTIVITY_TOOLS:ReadonlySet<string>=new Set(["resolve","bash","read_file","list_dir","grep","glob","recall","output_page","tool_search","skill_search"]);

export function isExplorationTool(name: string, input: Readonly<Record<string, unknown>> = {}): boolean {
  if (["resolve", "read_file", "list_dir", "grep", "glob", "recall", "output_page", "tool_search", "skill_search"].includes(name)) return true;
  if (name !== "bash") return false;
  const command = String(input.command ?? "").trim();
  return /^(?:pwd\s*$|(?:rg|ls|cat|head|tail|grep|tree|wc)\s|sed\s+-n\b|git\s+(?:status|diff|log|show)\b)/.test(command);
}

const operationsLabel = (count: number): string => count === 1 ? tr("1 operazione", "1 operation") : tr("{count} operazioni", "{count} operations", { count });
export function toolActivityTitle(exploration: boolean, count: number, running = false): string {
  if (!exploration) return operationsLabel(count);
  const title = running ? tr("Esplorazione in corso", "Exploring") : tr("Esplorato", "Explored");
  return title + (count > 1 ? " · " + operationsLabel(count) : "");
}


export const TEAM_ACTIVITY_TOOLS:ReadonlySet<string>=new Set(["list_agents","team_report","team_inbox","team_wait"]);
export function teamActivityTitle(count:number,running=false):string{
 return tr("Segue il team","Following the team")+" · "+(count===1?tr("1 controllo","1 check"):tr("{count} controlli","{count} checks",{count}))+(running?" · "+tr("in corso","running"):"");
}

export function discoveryCorrection(output:string):boolean{
 if(output.length>256000)return false;
 try{return ['invalid_input','stale_contract','budget_exceeded'].includes(JSON.parse(output)?.status);}catch{return false;}
}
export function discoveryActivityTitle(count:number,corrections:number,running=false):string{
 return tr('Strumenti','Tools')+' · '+operationsLabel(count)
  +(corrections?' · '+tr('{count} correzioni','{count} corrections',{count:corrections}):'')+(running?' · '+tr('in corso','running'):'');
}

export const MEMORY_ACTIVITY_TOOLS: ReadonlySet<string> = new Set(["memory_save", "memory_read", "memory_delete"]);
export interface MemoryActivityCounts {created: number; updated: number; read: number; deleted: number; failed: number}
export const emptyMemoryActivity = (): MemoryActivityCounts => ({created: 0, updated: 0, read: 0, deleted: 0, failed: 0});
export function recordMemoryActivity(counts: MemoryActivityCounts, tool: string, result: {isError?: boolean; output: string; structuredContent?: Record<string, unknown>}): MemoryActivityCounts {
  const action = result.structuredContent?.["action"];
  const kind: keyof MemoryActivityCounts = result.isError ? "failed" : tool === "memory_read" ? "read" : tool === "memory_delete" ? "deleted"
    : action === "updated" || /memoria aggiornata/i.test(result.output) ? "updated" : "created";
  return {...counts, [kind]: counts[kind] + 1};
}
export function memoryActivityTitle(count: number, counts: MemoryActivityCounts, running = false): string {
  const labels: Record<keyof MemoryActivityCounts, string> = {created: tr("salvate", "saved"), updated: tr("aggiornate", "updated"), read: tr("lette", "read"), deleted: tr("eliminate", "deleted"), failed: tr("errori", "errors")};
  return [tr("Memorie", "Memories"), operationsLabel(count),
    ...Object.entries(counts).filter(([,value]) => value > 0).map(([key,value]) => `${labels[key as keyof MemoryActivityCounts]}: ${value}`),
    ...running ? [tr("in corso", "running")] : []].join(" · ");
}

export const CODE_ACTIVITY_TOOLS: ReadonlySet<string> = new Set(["code_map", "architecture_map"]);
export interface CodeActivityCounts {built: number; searched: number; viewed: number; noted: number; failed: number}
export const emptyCodeActivity = (): CodeActivityCounts => ({built: 0, searched: 0, viewed: 0, noted: 0, failed: 0});
export function recordCodeActivity(counts: CodeActivityCounts, tool: string, input: Readonly<Record<string, unknown>> | undefined, isError?: boolean): CodeActivityCounts {
  const action = tool === "architecture_map" ? "build" : String(input?.["action"] ?? "");
  const kind: keyof CodeActivityCounts = isError ? "failed" : action === "build" ? "built" : action === "search" ? "searched"
    : action === "note" || action === "unnote" ? "noted" : "viewed";
  return {...counts, [kind]: counts[kind] + 1};
}
export function codeActivityTitle(count: number, counts: CodeActivityCounts, running = false): string {
  const labels: Record<keyof CodeActivityCounts, string> = {built: tr("mappe", "maps"), searched: tr("ricerche", "searches"), viewed: tr("consultazioni", "views"), noted: tr("note", "notes"), failed: tr("errori", "errors")};
  return [tr("Code map", "Code map"), operationsLabel(count),
    ...Object.entries(counts).filter(([,value]) => value > 0).map(([key,value]) => `${labels[key as keyof CodeActivityCounts]}: ${value}`),
    ...running ? [tr("in corso", "running")] : []].join(" · ");
}
export function codeActivityLabel(tool: string, input: Readonly<Record<string, unknown>> = {}): string {
  if (tool === "architecture_map") return "architecture";
  const action = String(input["action"] ?? "");
  const target = String(input["query"] ?? input["id"] ?? input["title"] ?? "").replace(/\s+/g, " ").trim().slice(0, 48);
  return target ? `${action} ${target}` : action;
}

export function extensionActivityTitle(owner: string, count: number, running = false): string {
  const name = owner.replace(/^(?:plugin:|user:)/, "").replace(/\.(?:ts|js|mjs)$/, "");
  return tr("Estensione {name}", "Extension {name}", {name}) + " · "
    + (count === 1 ? tr("1 operazione", "1 operation") : tr("{count} operazioni", "{count} operations", {count}))
    + (running ? " · " + tr("in corso", "running") : "");
}
