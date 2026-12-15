import {validateStoreObservation} from "./mod-store-observation.js";
import {clientData} from "./mod-client-data.js";
import { validModSummary } from "./mod-summary-result.js";
import { isString, isRecord } from "../core/values.js";
type Data = Record<string, unknown>;

const finite = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
const nonnegative = (value: unknown) => finite(value) && value >= 0;
const kind = (value: unknown) => value === "file" || value === "dir" || value === "other";
const optional = (value: Data, key: string, check: (value: unknown) => boolean) => value[key] === undefined || check(value[key]);

const boolean = (value: unknown) => typeof value === "boolean";
const allItems = (value: unknown, check: (value: unknown) => boolean) => {
  if (!Array.isArray(value)) return false;
  for (const item of value) if (!check(item)) return false;
  return true;
};
const nullableString = (value: unknown) => value === null || isString(value);
const toolUse = (value: unknown) => isRecord(value) && isString(value.tool_use_id) && isString(value.tool) && isRecord(value.input)
  && optional(value, "text", isString) && optional(value, "isError", boolean);
const toolResult = (value: unknown) => isRecord(value) && isString(value.tool_use_id) && isString(value.text) && boolean(value.isError);
const sessionMessage = (value: unknown) => isRecord(value) && (value.role === "assistant" || value.role === "user") && isString(value.text)
  && allItems(value.toolUses, toolUse) && optional(value, "toolResults", results => allItems(results, toolResult));

export function validateModResult(event: string, input: Data, value: unknown): void {
  if (event === "store.get") { validateStoreObservation(value); return; }
  if (isRecord(value) && (Object.hasOwn(value, "deny") || Object.hasOwn(value, "drop"))) {
    if (!optional(value, "deny", isString) || !optional(value, "drop", isString)) throw new Error(`Decisione ${event} non valida`);
    if (typeof value.deny === "string" || typeof value.drop === "string") return;
  }
  let valid = true;
  switch (event) {
    case "ui.blit":valid=isRecord(value)&&Object.keys(value).length===0;break;
    case "ui.message":valid=isRecord(value)&&Object.keys(value).every(key=>key==="props");if(valid&&Object.hasOwn(value as Data,"props"))clientData((value as Data).props);break;
    case "agent.register":valid=isRecord(value)&&isString(value.agent);break;
    case "agent.list":valid=allItems(value,agent=>isRecord(agent)&&isString(agent.id)&&isString(agent.description)&&isString(agent.type)&&isString(agent.status)&&optional(agent,'name',isString)&&optional(agent,'spawnedBy',isString)&&optional(agent,'parentId',isString));break;
    case "agent.spawn":valid=isRecord(value)&&isString(value.model)&&optional(value,'agentId',isString);break;
    case "fs.read":
      valid = input.as === "bytes" ? isRecord(value) && typeof value.base64 === "string"
        && /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value.base64)
        && Buffer.from(value.base64, "base64").toString("base64") === value.base64 : isString(value);
      break;
    case "fs.write": valid = value === undefined; break;
    case "fs.exists": valid = boolean(value); break;
    case "fs.list":
      valid = allItems(value, entry => isRecord(entry) && isString(entry.name) && kind(entry.kind)
        && optional(entry, "size", nonnegative) && optional(entry, "isLink", boolean));
      break;
    case "fs.stat":
      valid = isRecord(value) && value.exists === true && kind(value.kind) && nonnegative(value.size)
        && finite(value.mtimeMs) && boolean(value.isLink) && optional(value, "realPath", isString);
      break;
    case "fs.ancestors":
      valid = allItems(value, entry => isRecord(entry) && isString(entry.dir) && isString(entry.name) && isString(entry.content)
        && allItems(entry.parts, part => isRecord(part) && isString(part.path) && isString(part.content)));
      break;
    case "mcp.connect":
    case "mcp.call": valid = isString(value); break;
    case "process.run":
      valid = isRecord(value) && isString(value.stdout) && isString(value.stderr) && (value.exitCode === null || Number.isInteger(value.exitCode))
        && optional(value, "signal", signal => signal === null || isString(signal)) && optional(value, "truncated", boolean);
      break;
    case "http.fetch":
      valid = isRecord(value) && boolean(value.ok) && Number.isInteger(value.status) && Number(value.status) >= 100 && Number(value.status) <= 599
        && isString(value.text) && isString(value.statusText) && isString(value.url) && isRecord(value.headers) && Object.values(value.headers).every(isString);
      break;
    case "model.complete":
    case "model.fork":
      valid = isRecord(value) && boolean(value.isAnswered) && isString(value.model)
        && (value.isAnswered ? isString(value.text) && optional(value, "truncated", boolean) : isString(value.reason))
        && optional(value, "usage", usage => isRecord(usage) && Object.values(usage).every(item => item === undefined || nonnegative(item)));
      break;
    case "model.classify": valid = value === undefined || isString(value) && Array.isArray(input.labels) && input.labels.includes(value); break;
    case "prompt.read":
    case "prompt.fill":
      valid = isRecord(value) && isString(value.text) && Number.isInteger(value.cursor) && Number(value.cursor) >= 0 && Number(value.cursor) <= (value.text as string).length
        && (event !== "prompt.fill" || boolean(value.isFilled));
      break;
    case "prompt.suggest": valid = isRecord(value) && boolean(value.isShown); break;
    case "session.cwd":
    case "session.root":
    case "session.id":
    case "session.model": valid = typeof value === "string" && value.length > 0; break;
    case "session.turns": valid = Number.isInteger(value) && Number(value) >= 0; break;
    case "session.messages": valid = allItems(value, sessionMessage); break;
    case "session.surface": valid = nullableString(value); break;
    case "session.surfaces": valid = allItems(value, isString); break;
    case "session.version": valid = isRecord(value) && isString(value.version) && optional(value, "base", isString); break;
    case "session.authorize": valid = value === null || isRecord(value) && isString(value.handle) && (value.kind === "bearer" || value.kind === "api-key"); break;
    case "session.repo":
      valid = value === null || isRecord(value) && isString(value.root) && nullableString(value.remote) && nullableString(value.name) && boolean(value.internal);
      break;
    case "session.usage":
      valid = isRecord(value) && isRecord(value.context) && nonnegative(value.context.window) && nonnegative(value.context.tokens)
        && optional(value.context, "percent", percent => nonnegative(percent) && Number(percent) <= 100)
        && optional(value.context, "breakdown", validModSummary)
        && allItems(value.rateLimits, limit => isRecord(limit) && isString(limit.kind) && nonnegative(limit.percentUsed) && optional(limit, "resetsAt", isString))
        && optional(value, "cost", cost => isRecord(cost) && nonnegative(cost.usd));
      break;
    case "env.get": valid = value === undefined || isString(value); break;
    case "env.set":
    case "store.set":
    case "store.delete": valid = value === undefined; break;
    case "store.keys": valid = allItems(value, isString); break;
  }
  if (!valid) throw new Error(`Risultato ${event} non valido`);
}
