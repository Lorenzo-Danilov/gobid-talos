import type { Tool } from "../core/types.js";
import { vaultName } from "../core/project-vault.js";

const PLACEHOLDER = /\{\{\s*([A-Za-z_][A-Za-z0-9_]{0,127})\s*\}\}/g;
const MAX_BATCH_STEPS = 12;

export type VaultFieldSpec = { readonly kind: "name"; readonly name: string } | { readonly kind: "template"; readonly template: string; readonly names: readonly string[] };

export function vaultTemplateNames(template: unknown): string[] {
  if (typeof template !== "string" || !template || template.length > 2000) throw new Error("vault_text deve essere un testo fino a 2000 caratteri con almeno un {{NOME}}.");
  const names = [...template.matchAll(PLACEHOLDER)].map(match => vaultName(match[1]));
  if (!names.length) throw new Error("vault_text deve contenere almeno un {{NOME}} del vault.");
  if (names.length > 20) throw new Error("vault_text accetta al massimo 20 variabili.");
  return [...new Set(names)];
}

export function fillVaultTemplate(template: string, values: Readonly<Record<string, string>>): string {
  return template.replace(PLACEHOLDER, (_match, name: string) => {
    const value = values[name];
    if (value === undefined) throw new Error(`Variabile ${name} assente nel vault del progetto.`);
    return value;
  });
}

export function vaultFieldSpec(item: Record<string, unknown>): VaultFieldSpec | undefined {
  const hasName = item["vault_secret"] !== undefined, hasTemplate = item["vault_text"] !== undefined;
  if (hasName && hasTemplate) throw new Error("Usa vault_secret oppure vault_text, non entrambi.");
  if (hasName) return { kind: "name", name: vaultName(item["vault_secret"]) };
  if (hasTemplate) return { kind: "template", template: String(item["vault_text"]), names: vaultTemplateNames(item["vault_text"]) };
  return undefined;
}

export function expandVaultFill(input: Record<string, unknown>): Record<string, unknown> {
  const map = input["vault_fill"];
  if (map === undefined) return input;
  if (!map || typeof map !== "object" || Array.isArray(map) || !Object.keys(map).length) throw new Error("vault_fill deve essere una mappa target_id: NOME oppure target_id: modello con {{NOME}}.");
  const steps = Array.isArray(input["steps"]) ? input["steps"] as Record<string, unknown>[] : [];
  const fills = Object.entries(map as Record<string, unknown>).map(([target, value]) => {
    if (typeof value !== "string" || !value) throw new Error(`vault_fill.${target} deve essere un nome del vault o un modello {{NOME}}.`);
    return value.includes("{{")
      ? { action: "fill", target_id: target, clear: true, vault_text: value }
      : { action: "fill", target_id: target, clear: true, vault_secret: vaultName(value) };
  });
  if (fills.length + steps.length > MAX_BATCH_STEPS) throw new Error(`vault_fill e steps insieme superano ${MAX_BATCH_STEPS} passaggi.`);
  const { vault_fill: _expanded, ...rest } = input;
  return { ...rest, steps: [...fills, ...steps] };
}

const VAULT_TEXT_PROPERTY = { type: "string", description: "Per fill e type: testo con uno o piu' {{NOME}} del vault (es. \"{{DB_USER}}:{{DB_PASSWORD}}\"), composto senza che i valori passino dalla chat. Alternativo a text e vault_secret." };
const VAULT_SECRET_PROPERTY = { type: "string", description: "Per fill e type: nome di un valore del vault da digitare al posto di text. Solo il nome, mai il valore; con type si digita nella finestra attiva senza passare dagli appunti." };
const VAULT_FILL_PROPERTY = { type: "object", additionalProperties: { type: "string" }, description: "Compila piu' campi in una chiamata e con una sola conferma: target_id di computer_inspect -> NOME del vault o modello con {{NOME}}. Diventano passaggi fill (clear) prima di steps; i valori env collegati sono sempre quelli attuali." };

type ObjectSchema = { properties?: Record<string, unknown>; required?: string[] };

function extendSchema(name: string, schema: ObjectSchema): ObjectSchema {
  if (!schema.properties) return schema;
  if (name === "computer_fill") return { ...schema, properties: { ...schema.properties, vault_text: VAULT_TEXT_PROPERTY } };
  if (name === "computer_type") return { ...schema,
    ...(schema.required ? { required: schema.required.filter(key => key !== "text") } : {}),
    properties: { ...schema.properties, vault_secret: VAULT_SECRET_PROPERTY, vault_text: VAULT_TEXT_PROPERTY } };
  if (name !== "computer_batch") return schema;
  const steps = schema.properties["steps"] as { items?: { properties?: Record<string, unknown> } } | undefined;
  const items = steps?.items?.properties ? { ...steps.items, properties: { ...steps.items.properties, vault_secret: VAULT_SECRET_PROPERTY, vault_text: VAULT_TEXT_PROPERTY } } : steps?.items;
  return { ...schema,
    ...(schema.required ? { required: schema.required.filter(key => key !== "steps") } : {}),
    properties: { ...schema.properties, ...(steps ? { steps: { ...steps, items } } : {}), vault_fill: VAULT_FILL_PROPERTY } };
}

export function withVaultSchema(tool: Tool): Tool {
  if (!["computer_fill", "computer_type", "computer_batch"].includes(tool.name)) return tool;
  const shaped = tool as { schema?: ObjectSchema; inputSchema?: ObjectSchema };
  return {
    ...tool,
    ...(shaped.schema ? { schema: extendSchema(tool.name, shaped.schema) } : {}),
    ...(shaped.inputSchema ? { inputSchema: extendSchema(tool.name, shaped.inputSchema) } : {}),
  } as Tool;
}
