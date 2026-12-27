import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { talosConfigDir } from "../core/env-paths.js";
import { isRecord } from "../core/values.js";
import { IntegrationStore } from "../integrations/store.js";
import { activityOperations } from "./activity.js";
import { capabilityOperations } from "./capabilities.js";
import { EnterpriseError } from "./errors.js";
import { withoutSecrets } from "./hidden-values.js";
import { memoryOperations } from "./memory.js";
import { requiredText, type Operations } from "./operation.js";
import { partOperations } from "./parts.js";
import { ruleOperations } from "./rules.js";
import { projectFileOperations } from "./project-files.js";
import { workOperations } from "./work.js";
import { workflowOperations } from "./workflows.js";

const LOG_BYTES = 5 * 1024 * 1024, TARGETS = ["name", "id", "kind", "project", "chat", "source", "integration"];
const changesFile = (env: NodeJS.ProcessEnv): string => join(talosConfigDir(env), "enterprise", "changes.jsonl");

function noteChange(env: NodeJS.ProcessEnv, operation: string, input: Readonly<Record<string, unknown>>, problem?: string): void {
  const file = changesFile(env), target = Object.fromEntries(TARGETS.flatMap(field => typeof input[field] === "string" ? [[field, (input[field] as string).slice(0, 300)]] : []));
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  if (existsSync(file) && statSync(file).size > LOG_BYTES) renameSync(file, file + ".old");
  appendFileSync(file, JSON.stringify(withoutSecrets({ at: Date.now(), operation, target, ...(problem === undefined ? { done: true } : { done: false, problem: problem.slice(0, 500) }) })) + "\n", { mode: 0o600 });
}

const ownOperations: Operations = {
  "integrations.list": { write: false, about: "Applicazioni collegate a Talos", fields: {}, run: (_input, env) => new IntegrationStore(env).catalog() },
  "integrations.runs": { write: false, about: "Esecuzioni di un'applicazione, passo per passo", fields: { integration: "id" }, run: (input, env) => ({ runs: new IntegrationStore(env).runs(input["integration"]) }) },
  "integrations.remove": { write: true, about: "Toglie un'applicazione dall'elenco con le sue esecuzioni", fields: { integration: "id" }, run: (input, env) => {
    const store = new IntegrationStore(env), { id } = store.read(requiredText(input, "integration"));
    store.remove(id);
    return { id };
  } },
  "changes.list": { write: false, about: "Ultime 200 modifiche fatte da qui", fields: {}, run: (_input, env) => {
    const file = changesFile(env);
    return { changes: existsSync(file) ? readFileSync(file, "utf8").trim().split("\n").slice(-200).reverse().map(line => JSON.parse(line) as unknown) : [] };
  } },
};

const OPERATIONS: Operations = { ...ruleOperations, ...capabilityOperations, ...partOperations, ...memoryOperations, ...activityOperations, ...workflowOperations, ...workOperations, ...projectFileOperations, ...ownOperations };

export function enterpriseOperations(): readonly { readonly name: string; readonly write: boolean; readonly about: string; readonly fields: Readonly<Record<string, string>> }[] {
  return Object.entries(OPERATIONS).map(([name, { write, about, fields }]) => ({ name, write, about, fields }));
}

export async function runEnterpriseOperation(env: NodeJS.ProcessEnv, request: unknown): Promise<unknown> {
  if (!isRecord(request)) throw new EnterpriseError("la richiesta deve essere un oggetto JSON");
  const { operation: name, ...input } = request, operation = typeof name === "string" && Object.hasOwn(OPERATIONS, name) ? OPERATIONS[name] : undefined;
  if (!operation) throw new EnterpriseError(`operazione sconosciuta: ${String(name)}`, "not_found");
  const extra = Object.keys(input).find(field => !Object.hasOwn(operation.fields, field));
  if (extra) throw new EnterpriseError(`campo sconosciuto per ${String(name)}: ${extra}`);
  if (!operation.write) return operation.run(input, env);
  try {
    const result = await operation.run(input, env);
    noteChange(env, String(name), input);
    return result;
  } catch (error) {
    noteChange(env, String(name), input, error instanceof Error ? error.message : String(error));
    throw error;
  }
}
