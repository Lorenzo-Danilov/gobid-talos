import { containsSecret, redactSecrets } from "../core/secrets.js";
import { isRecord } from "../core/values.js";
import { EnterpriseError } from "./errors.js";

export const HIDDEN = "<nascosto>";
const PRIVATE_FIELD = /^(?:api_?key|authorization|.*(?:token|secret|password|passphrase))$/i, PRIVATE_TABLE = /^(?:env|(?:http_)?headers)$/i, REFERENCE = /^\$\{[^}]+\}$/;

export function withHiddenValues(value: unknown, field = "", hidden = false): unknown {
  if (typeof value === "string") return value && !REFERENCE.test(value) && (hidden || PRIVATE_FIELD.test(field) || containsSecret(value)) ? HIDDEN : value;
  if (Array.isArray(value)) return value.map(item => withHiddenValues(item, "", hidden));
  return isRecord(value) ? Object.fromEntries(Object.entries(value).map(([name, item]) => [name, withHiddenValues(item, name, hidden || PRIVATE_TABLE.test(field))])) : value;
}

export function withRestoredValues(next: unknown, current: unknown): unknown {
  if (next === HIDDEN) {
    if (current === undefined) throw new EnterpriseError("un valore nascosto non corrisponde a nessun valore salvato: scrivilo per intero");
    return current;
  }
  if (Array.isArray(next)) {
    if (!JSON.stringify(next).includes(JSON.stringify(HIDDEN))) return next;
    if (JSON.stringify(next) !== JSON.stringify(withHiddenValues(current))) throw new EnterpriseError("un elenco con valori nascosti si cambia solo riscrivendolo per intero");
    return current;
  }
  return isRecord(next) ? Object.fromEntries(Object.entries(next).map(([name, item]) => [name, withRestoredValues(item, isRecord(current) && Object.hasOwn(current, name) ? current[name] : undefined)])) : next;
}

export function withoutSecrets<T>(value: T): T {
  if (typeof value === "string") return redactSecrets(value) as T;
  if (Array.isArray(value)) return value.map(withoutSecrets) as T;
  return isRecord(value) ? Object.fromEntries(Object.entries(value).map(([name, item]) => [name, withoutSecrets(item)])) as T : value;
}
