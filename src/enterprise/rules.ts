import { join } from "node:path";
import { talosConfigDir } from "../core/env-paths.js";
import { enterpriseView } from "../core/enterprise-view.js";
import { globalConfigFile } from "../core/global-config-file.js";
import { MANAGED_SYSTEM_FILE, checkManagedFields, managedPolicyFiles } from "../core/managed-policy.js";
import { normalizePermissionRules, ruleParts, schemaReference, type PermissionRules } from "../core/permission-rules.js";
import { registryPolicy } from "../core/registry-policy.js";
import { settingsSchema, type SettingsSchemaName } from "../core/settings-schema.js";
import { outputSchemaError } from "../core/structured-output.js";
import { isRecord } from "../core/values.js";
import { checkManagedHooks } from "../hooks/store.js";
import { EnterpriseError } from "./errors.js";
import { withHiddenValues, withRestoredValues } from "./hidden-values.js";
import { fieldsOf, optionalText, requiredText, textList, type OperationInput, type Operations } from "./operation.js";
import { changeSettingsFile, patched, readSettingsFile } from "./settings-file.js";

type Fields = Readonly<Record<string, unknown>>;
const RULE_KINDS = ["allow", "ask", "deny"] as const;

function assertSchema(name: SettingsSchemaName, values: Fields): void {
  const problem = outputSchemaError(settingsSchema(name) as Record<string, unknown>, values);
  if (problem) throw new EnterpriseError(`valore non valido: ${problem}`);
}

function companySource(input: OperationInput, env: NodeJS.ProcessEnv): string {
  if (registryPolicy(env)) throw new EnterpriseError("le regole aziendali arrivano dal registro di Windows: si cambiano da li'", "unsupported");
  const files = managedPolicyFiles(env), wanted = optionalText(input, "source") ?? files[0] ?? MANAGED_SYSTEM_FILE;
  if (wanted !== MANAGED_SYSTEM_FILE && !files.includes(wanted)) throw new EnterpriseError("source non e' un file di regole aziendali in uso", "not_found");
  return wanted;
}

function assertCompanyRules(values: Fields, source: string): void {
  assertSchema("managed", values);
  checkManagedFields(values, source);
  const flows = Object.values(isRecord(values["automationFlows"]) ? values["automationFlows"] : {}) as Fields[];
  for (const rules of [values, ...flows]) {
    normalizePermissionRules(rules["permissions"] ?? (rules === values ? values : {}));
    checkManagedHooks(rules["hooks"]);
  }
}

function changeCompany(input: OperationInput, env: NodeJS.ProcessEnv, change: (current: Fields) => Fields): { readonly source: string; readonly revision: string } {
  const source = companySource(input, env);
  const revision = changeSettingsFile(source, requiredText(input, "revision"), current => {
    const next = change(current);
    assertCompanyRules(next, source);
    return next;
  }, 0o644);
  return { source, revision };
}

const flowsOf = (values: Fields): Fields => isRecord(values["automationFlows"]) ? values["automationFlows"] : {};

const personalRulesFile = (env: NodeJS.ProcessEnv): string => join(talosConfigDir(env), "permissions.json");
const rulesOf = (values: Fields): PermissionRules => normalizePermissionRules(values["permissions"] ?? values);

function savePersonal(env: NodeJS.ProcessEnv, revision: string, change: (current: PermissionRules) => PermissionRules): { readonly revision: string } {
  return { revision: changeSettingsFile(personalRulesFile(env), revision, current => ({ ...schemaReference(current), ...normalizePermissionRules(change(rulesOf(current))) })) };
}

export function personalToolRule(rules: PermissionRules, tool: string): "allow" | "ask" | "deny" | "default" {
  const strongest = [...RULE_KINDS].reverse().find(kind => rules[kind].some(rule => { const parts = ruleParts(rule); return parts?.tool === tool && parts.pattern === undefined; }));
  return strongest ?? "default";
}

export function readPersonalRules(env: NodeJS.ProcessEnv): { readonly revision: string; readonly permissions: PermissionRules } {
  const { revision, values } = readSettingsFile(personalRulesFile(env));
  return { revision, permissions: rulesOf(values) };
}

export const ruleOperations: Operations = {
  "company.view": { write: false, about: "Regole aziendali in vigore, flussi e file da cui arrivano", fields: {}, run: (_input, env) => enterpriseView(env) },
  "company.read": { write: false, about: "Contenuto completo di un file di regole aziendali, con la revisione da rimandare per modificarlo", fields: { source: "file, facoltativo" }, run: (input, env) => {
    const source = companySource(input, env), { revision, values } = readSettingsFile(source);
    return { source, sources: managedPolicyFiles(env), revision, rules: values };
  } },
  "company.set": { write: true, about: "Cambia i campi indicati delle regole aziendali e lascia gli altri", fields: { revision: "da company.read", set: "campi nuovi", remove: "nomi da togliere", source: "file, facoltativo" }, run: (input, env) =>
    changeCompany(input, env, current => patched(current, fieldsOf(input, "set"), textList(input, "remove"))) },
  "flows.save": { write: true, about: "Crea o sostituisce un flusso di automazione aziendale", fields: { name: "nome del flusso", rules: "regole del flusso", revision: "da company.read", source: "file, facoltativo" }, run: (input, env) =>
    changeCompany(input, env, current => ({ ...current, automationFlows: { ...flowsOf(current), [requiredText(input, "name")]: fieldsOf(input, "rules") } })) },
  "flows.remove": { write: true, about: "Toglie un flusso di automazione aziendale", fields: { name: "nome del flusso", revision: "da company.read", source: "file, facoltativo" }, run: (input, env) =>
    changeCompany(input, env, current => {
      const name = requiredText(input, "name"), flows = flowsOf(current);
      if (!Object.hasOwn(flows, name)) throw new EnterpriseError(`flusso sconosciuto: ${name}`, "not_found");
      return { ...current, automationFlows: patched(flows, {}, [name]) };
    }) },
  "rules.read": { write: false, about: "Regole personali dei permessi", fields: {}, run: (_input, env) => readPersonalRules(env) },
  "rules.save": { write: true, about: "Sostituisce le regole personali dei permessi", fields: { revision: "da rules.read", permissions: "allow, ask, deny" }, run: (input, env) =>
    savePersonal(env, requiredText(input, "revision"), () => normalizePermissionRules(fieldsOf(input, "permissions"))) },
  "tools.set": { write: true, about: "Permette, chiede conferma o vieta uno strumento", fields: { name: "strumento", rule: "allow, ask, deny o default", revision: "da rules.read o tools.list" }, run: (input, env) => {
    const name = requiredText(input, "name"), rule = requiredText(input, "rule");
    if (!/^[A-Za-z_][\w.:-]*$/.test(name)) throw new EnterpriseError("nome dello strumento non valido");
    if (rule !== "default" && !RULE_KINDS.some(kind => kind === rule)) throw new EnterpriseError("rule deve essere allow, ask, deny o default");
    return savePersonal(env, requiredText(input, "revision"), current => {
      const others = (kind: typeof RULE_KINDS[number]) => current[kind].filter(item => { const parts = ruleParts(item); return parts?.tool !== name || parts.pattern !== undefined; });
      const listed = (kind: typeof RULE_KINDS[number]) => [...others(kind), ...(rule === kind ? [name] : [])];
      return { allow: listed("allow"), ask: listed("ask"), deny: listed("deny") };
    });
  } },
  "settings.schema": { write: false, about: "Impostazioni esistenti, con tipo e spiegazione", fields: {}, run: () => settingsSchema("config") },
  "settings.read": { write: false, about: "Impostazioni di Talos; le chiavi salvate sono nascoste", fields: {}, run: (_input, env) => {
    const { revision, values } = readSettingsFile(globalConfigFile(env));
    return { revision, settings: withHiddenValues(values) };
  } },
  "settings.set": { write: true, about: "Cambia le impostazioni indicate: modello, impegno, lingua, provider e tutte le altre", fields: { revision: "da settings.read", set: "impostazioni nuove", remove: "nomi da togliere" }, run: (input, env) => {
    const set = fieldsOf(input, "set"), known = (settingsSchema("config") as { readonly properties: Fields }).properties, unknown = Object.keys(set).find(name => !Object.hasOwn(known, name));
    if (unknown) throw new EnterpriseError(`impostazione sconosciuta: ${unknown}`);
    return { revision: changeSettingsFile(globalConfigFile(env), requiredText(input, "revision"), current => {
      const next = patched(current, withRestoredValues(set, current) as Fields, textList(input, "remove"));
      assertSchema("config", next);
      return next;
    }) };
  } },
};
