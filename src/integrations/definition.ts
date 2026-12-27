import { isRecord } from "../core/values.js";

export const INTEGRATION_KINDS = ["flow", "app", "service"] as const;
export const NODE_KINDS = ["start", "step", "talos", "human", "end"] as const;
export type IntegrationKind = typeof INTEGRATION_KINDS[number];
export type NodeKind = typeof NODE_KINDS[number];

export interface IntegrationNode { readonly id: string; readonly name: string; readonly kind: NodeKind }
export interface IntegrationEdge { readonly from: string; readonly to: string; readonly label?: string; readonly conditional?: boolean }
export interface IntegrationMap {
  readonly schema: 1;
  readonly id: string;
  readonly name: string;
  readonly kind: IntegrationKind;
  readonly framework?: string;
  readonly description?: string;
  readonly url?: string;
  readonly nodes: readonly IntegrationNode[];
  readonly edges: readonly IntegrationEdge[];
}

export class IntegrationError extends Error {}

const MAX_NODES = 500, MAX_EDGES = 2000, SHORT_TEXT = 200, LONG_TEXT = 2000;
const INTEGRATION_ID = /^[a-z0-9][a-z0-9-]{0,63}$/, CONTROL = /\p{Cc}/u;

export function integrationId(value: unknown): string {
  if (typeof value !== "string" || !INTEGRATION_ID.test(value)) throw new IntegrationError("id dell'integrazione non valido: usa minuscole, numeri e trattini, al massimo 64 caratteri");
  return value;
}

export function shortText(value: unknown, field: string, limit = SHORT_TEXT): string {
  if (typeof value !== "string" || !value.trim() || value.length > limit || CONTROL.test(value)) throw new IntegrationError(`${field} non valido: serve un testo su una riga, al massimo ${limit} caratteri`);
  return value;
}

function choice<T extends string>(value: unknown, choices: readonly T[], fallback: T, field: string): T {
  if (value === undefined) return fallback;
  const found = choices.find(option => option === value);
  if (!found) throw new IntegrationError(`${field} non valido: usa ${choices.join(", ")}`);
  return found;
}

function webAddress(value: unknown): string {
  const text = shortText(value, "url", LONG_TEXT);
  const url = URL.canParse(text) ? new URL(text) : undefined;
  if (!url || !["http:", "https:"].includes(url.protocol) || url.username || url.password) throw new IntegrationError("url non valido: serve un indirizzo http o https senza credenziali");
  return text;
}

function rows(value: unknown, field: string, limit: number): readonly Record<string, unknown>[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > limit || !value.every(isRecord)) throw new IntegrationError(`${field} non valido: serve un elenco di oggetti, al massimo ${limit}`);
  return value;
}

export function parseIntegrationMap(value: unknown): IntegrationMap {
  if (!isRecord(value)) throw new IntegrationError("mappa dell'integrazione mancante");
  if (value["schema"] !== undefined && value["schema"] !== 1) throw new IntegrationError("versione della mappa non supportata: questa versione di Talos legge la 1");
  const nodes = rows(value["nodes"], "nodes", MAX_NODES).map((node): IntegrationNode => {
    const id = shortText(node["id"], "nodes.id");
    return { id, name: node["name"] === undefined ? id : shortText(node["name"], "nodes.name"), kind: choice(node["kind"], NODE_KINDS, "step", "nodes.kind") };
  });
  const known = new Set(nodes.map(node => node.id));
  if (known.size !== nodes.length) throw new IntegrationError("nodes contiene due passi con lo stesso id");
  const edges = rows(value["edges"], "edges", MAX_EDGES).map((edge): IntegrationEdge => {
    const from = shortText(edge["from"], "edges.from"), to = shortText(edge["to"], "edges.to");
    if (!known.has(from) || !known.has(to)) throw new IntegrationError(`edges collega un passo che non esiste: ${from} -> ${to}`);
    return { from, to, ...(edge["label"] === undefined ? {} : { label: shortText(edge["label"], "edges.label") }), ...(edge["conditional"] === true ? { conditional: true } : {}) };
  });
  return {
    schema: 1, id: integrationId(value["id"]), name: shortText(value["name"], "name"), kind: choice(value["kind"], INTEGRATION_KINDS, "flow", "kind"),
    ...(value["framework"] === undefined ? {} : { framework: shortText(value["framework"], "framework") }),
    ...(value["description"] === undefined ? {} : { description: shortText(value["description"], "description", LONG_TEXT) }),
    ...(value["url"] === undefined ? {} : { url: webAddress(value["url"]) }),
    nodes, edges,
  };
}
