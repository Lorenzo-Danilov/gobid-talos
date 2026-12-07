import {validateStoreObservation} from "./mod-store-observation.js";
import {clientData} from "./mod-client-data.js";
import { validModSummary } from "./mod-summary-result.js";
type Data = Record<string, unknown>;
const record = (value: unknown): value is Data => value !== null && typeof value === "object" && !Array.isArray(value);
const finite = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
const nonnegative = (value: unknown) => finite(value) && value >= 0;
const kind = (value: unknown) => value === "file" || value === "dir" || value === "other";
const optional = (value: Data, key: string, check: (value: unknown) => boolean) => value[key] === undefined || check(value[key]);
const string = (value: unknown) => typeof value === "string";
const boolean = (value: unknown) => typeof value === "boolean";
const list = (value: unknown, check: (value: unknown) => boolean) => {
  if (!Array.isArray(value)) return false;
  for (const item of value) if (!check(item)) return false;
  return true;
};
const nullableString = (value: unknown) => value === null || string(value);
const toolUse = (value: unknown) => record(value) && string(value.tool_use_id) && string(value.tool) && record(value.input)
  && optional(value, "text", string) && optional(value, "isError", boolean);
const toolResult = (value: unknown) => record(value) && string(value.tool_use_id) && string(value.text) && boolean(value.isError);
const sessionMessage = (value: unknown) => record(value) && (value.role === "assistant" || value.role === "user") && string(value.text)
  && list(value.toolUses, toolUse) && optional(value, "toolResults", results => list(results, toolResult));

export function validateModResult(event: string, input: Data, value: unknown): void {
  if (event === "store.get") { validateStoreObservation(value); return; }
  if (record(value) && (Object.hasOwn(value, "deny") || Object.hasOwn(value, "drop"))) {
    if (!optional(value, "deny", string) || !optional(value, "drop", string)) throw new Error(`Decisione ${event} non valida`);
    if (typeof value.deny === "string" || typeof value.drop === "string") return;
  }
  let valid = true;
  switch (event) {
    case "ui.blit":valid=record(value)&&Object.keys(value).length===0;break;
    case "ui.message":valid=record(value)&&Object.keys(value).every(key=>key==="props");if(valid&&Object.hasOwn(value as Data,"props"))clientData((value as Data).props);break;
    case "agent.register":valid=record(value)&&string(value.agent);break;
    case "agent.list":valid=list(value,agent=>record(agent)&&string(agent.id)&&string(agent.description)&&string(agent.type)&&string(agent.status)&&optional(agent,'name',string)&&optional(agent,'spawnedBy',string)&&optional(agent,'parentId',string));break;
    case "agent.spawn":valid=record(value)&&string(value.model)&&optional(value,'agentId',string);break;
    case "fs.read":
      valid = input.as === "bytes" ? record(value) && typeof value.base64 === "string"
        && /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value.base64)
        && Buffer.from(value.base64, "base64").toString("base64") === value.base64 : string(value);
      break;
    case "fs.write": valid = value === undefined; break;
    case "fs.exists": valid = boolean(value); break;
    case "fs.list":
      valid = list(value, entry => record(entry) && string(entry.name) && kind(entry.kind)
        && optional(entry, "size", nonnegative) && optional(entry, "isLink", boolean));
      break;
    case "fs.stat":
      valid = record(value) && value.exists === true && kind(value.kind) && nonnegative(value.size)
        && finite(value.mtimeMs) && boolean(value.isLink) && optional(value, "realPath", string);
      break;
    case "fs.ancestors":
      valid = list(value, entry => record(entry) && string(entry.dir) && string(entry.name) && string(entry.content)
        && list(entry.parts, part => record(part) && string(part.path) && string(part.content)));
      break;
    case "mcp.connect":
    case "mcp.call": valid = string(value); break;
    case "process.run":
      valid = record(value) && string(value.stdout) && string(value.stderr) && (value.exitCode === null || Number.isInteger(value.exitCode))
        && optional(value, "signal", signal => signal === null || string(signal)) && optional(value, "truncated", boolean);
      break;
    case "http.fetch":
      valid = record(value) && boolean(value.ok) && Number.isInteger(value.status) && Number(value.status) >= 100 && Number(value.status) <= 599
        && string(value.text) && string(value.statusText) && string(value.url) && record(value.headers) && Object.values(value.headers).every(string);
      break;
    case "model.complete":
    case "model.fork":
      valid = record(value) && boolean(value.isAnswered) && string(value.model)
        && (value.isAnswered ? string(value.text) && optional(value, "truncated", boolean) : string(value.reason))
        && optional(value, "usage", usage => record(usage) && Object.values(usage).every(item => item === undefined || nonnegative(item)));
      break;
    case "model.classify": valid = value === undefined || string(value) && Array.isArray(input.labels) && input.labels.includes(value); break;
    case "prompt.read":
    case "prompt.fill":
      valid = record(value) && string(value.text) && Number.isInteger(value.cursor) && Number(value.cursor) >= 0 && Number(value.cursor) <= (value.text as string).length
        && (event !== "prompt.fill" || boolean(value.isFilled));
      break;
    case "prompt.suggest": valid = record(value) && boolean(value.isShown); break;
    case "session.cwd":
    case "session.root":
    case "session.id":
    case "session.model": valid = typeof value === "string" && value.length > 0; break;
    case "session.turns": valid = Number.isInteger(value) && Number(value) >= 0; break;
    case "session.messages": valid = list(value, sessionMessage); break;
    case "session.surface": valid = nullableString(value); break;
    case "session.surfaces": valid = list(value, string); break;
    case "session.version": valid = record(value) && string(value.version) && optional(value, "base", string); break;
    case "session.authorize": valid = value === null || record(value) && string(value.handle) && (value.kind === "bearer" || value.kind === "api-key"); break;
    case "session.repo":
      valid = value === null || record(value) && string(value.root) && nullableString(value.remote) && nullableString(value.name) && boolean(value.internal);
      break;
    case "session.usage":
      valid = record(value) && record(value.context) && nonnegative(value.context.window) && nonnegative(value.context.tokens)
        && optional(value.context, "percent", percent => nonnegative(percent) && Number(percent) <= 100)
        && optional(value.context, "breakdown", validModSummary)
        && list(value.rateLimits, limit => record(limit) && string(limit.kind) && nonnegative(limit.percentUsed) && optional(limit, "resetsAt", string))
        && optional(value, "cost", cost => record(cost) && nonnegative(cost.usd));
      break;
    case "env.get": valid = value === undefined || string(value); break;
    case "env.set":
    case "store.set":
    case "store.delete": valid = value === undefined; break;
    case "store.keys": valid = list(value, string); break;
  }
  if (!valid) throw new Error(`Risultato ${event} non valido`);
}
