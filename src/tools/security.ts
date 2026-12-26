import { previewPermissionImport, applyPermissionImport, type PermissionScope } from "../core/permission-import.js";
import type { ToolRegistry } from "./registry.js";
import { sandboxPolicy, sandboxBackend, saveSandboxPolicy, type SandboxPolicy } from "../core/sandbox.js";
import { loadPermissionRules, normalizePermissionRules, savePermissionRules, type PermissionRules } from "../core/permission-rules.js";
import { addSessionRules, countRules, secretRulesNotice, splitSecretRules } from "../core/permission-secrets.js";
import type { ToolContext } from "../core/types.js";

function secretRules(rules: PermissionRules, env: NodeJS.ProcessEnv, ctx: ToolContext) {
  const { saved, sessionOnly } = splitSecretRules(rules, env), session = ctx.liveSession?.();
  const notice = secretRulesNotice(sessionOnly, env, session);
  return { saved, notice, blocked: countRules(sessionOnly) > 0 && !session, keep: () => { if (session) addSessionRules(session, sessionOnly); } };
}

export function registerSecurityTools(tools: ToolRegistry, env: NodeJS.ProcessEnv): void {
  tools.register({ name: "sandbox_settings", execution: "serial", capabilities: ["security.sandbox"],
    description: "Legge o configura l’isolamento OS di bash e del kernel JS. Linux/WSL richiede bubblewrap; macOS sandbox-exec. Nessun ripiego automatico fuori sandbox. network=false isola la rete; con network=true, allowedDomains limita HTTP/CONNECT su Linux/WSL tramite proxy e filtro syscall. allowedDomains=[] nega tutte le destinazioni, null rimuove il filtro. deniedDomains vieta singoli siti e i loro sottodomini, anche senza allowedDomains, e vince sempre. allowedPorts predefinite 80/443; allowPrivateNetwork=false blocca IP locali/privati anche tramite DNS. protectCredentials maschera directory e variabili sensibili. askReadPaths (vuoto di base) elenca percorsi nascosti che un comando puo' leggere dopo una conferma, una volta sola; la cartella di Talos resta sempre nascosta. Ogni modifica richiede conferma manuale esplicita.",
    schema: { type: "object", properties: { action: { type: "string", enum: ["status", "set"] }, policy: { type: "object", additionalProperties: false, properties: { enabled: { type: "boolean" }, network: { type: "boolean" }, protectCredentials: { type: "boolean" }, writePaths: { type: "array", items: { type: "string" } }, denyReadPaths: { type: "array", items: { type: "string" } }, askReadPaths: { type: "array", items: { type: "string" }, maxItems: 100 }, allowedDomains: { anyOf: [{ type: "array", items: { type: "string", maxLength: 253 }, maxItems: 100 }, { type: "null" }] }, deniedDomains: { type: "array", items: { type: "string", maxLength: 253 }, maxItems: 100 }, allowedPorts: { type: "array", items: { type: "integer", minimum: 1, maximum: 65535 }, maxItems: 100 }, allowPrivateNetwork: { type: "boolean" } } } } },
    handler: async (input, ctx) => {
      if (input["action"] !== "set") return JSON.stringify({ policy: sandboxPolicy(env), backend: sandboxBackend(env) ?? null });
      const policy = { ...sandboxPolicy(env), ...(input["policy"] as Partial<SandboxPolicy>) };
      if (!await ctx.confirm("permission_rule_ask", `Modifica isolamento OS:\n${JSON.stringify(policy, null, 2)}`, ctx.signal)) return { isError: true, output: "Modifica sandbox non autorizzata" };
      ctx.signal.throwIfAborted(); saveSandboxPolicy(env, policy); return JSON.stringify({ policy: sandboxPolicy(env), backend: sandboxBackend(env) ?? null });
    },
  }, true);
  tools.register({ name: "permissions_manage", execution: "serial", capabilities: ["security.permissions"],
    description: "Legge o imposta regole persistenti allow/ask/deny. preview_import/import importa solo permissions dai settings Claude in scope user/project/local, senza segreti né cambi di fiducia. managed resta configurato dall’amministratore. deny prevale sempre su ask e allow. Le regole amministrative e quelle del progetto fidato vengono aggiunte senza poter essere sovrascritte. Modificare le regole personali richiede conferma manuale, anche in modalità automatica.",
    schema: { type: "object", properties: { action: { type: "string", enum: ["list", "set", "preview_import", "import"] }, scope: { type: "string", enum: ["user", "project", "local"] }, file: { type: "string" }, rules: { type: "object", properties: { allow: { type: "array", items: { type: "string" } }, ask: { type: "array", items: { type: "string" } }, deny: { type: "array", items: { type: "string" } } } } } },
    handler: async (input, ctx) => {
      if (["preview_import", "import"].includes(String(input["action"]))) {
        const plan = previewPermissionImport(env, ctx.cwd, String(input["scope"] ?? "user") as PermissionScope, typeof input["file"] === "string" ? input["file"] : undefined);
        if (input["action"] === "preview_import") return JSON.stringify(plan);
        const secrets = secretRules(plan.rules, env, ctx);
        if (secrets.blocked) return { isError: true, output: secrets.notice };
        if (!await ctx.confirm("permission_rule_ask", `${secrets.notice ? secrets.notice + "\n" : ""}Importa soltanto regole dei permessi da ${plan.source}\nScope: ${plan.scope}\n${JSON.stringify(plan.rules, null, 2)}\n${plan.warnings.join("\n")}\nLe regole deny restano prevalenti. La fiducia del progetto resta quella corrente.`, ctx.signal)) return { isError: true, output: "Importazione permessi non autorizzata" };
        ctx.signal.throwIfAborted(); const rules = applyPermissionImport(env, ctx.cwd, plan); secrets.keep(); return JSON.stringify({ rules, scope: plan.scope, warnings: plan.warnings, ...(secrets.notice ? { notice: secrets.notice } : {}) });
      }
      if (input["action"] !== "set") return JSON.stringify(loadPermissionRules(env, ctx.cwd, false));
      const rules = normalizePermissionRules(input["rules"]);
      const secrets = secretRules(rules, env, ctx);
      if (secrets.blocked) return { isError: true, output: secrets.notice };
      if (!await ctx.confirm("permission_rule_ask", `Sostituisci le regole personali dei permessi:\n${JSON.stringify(secrets.saved, null, 2)}${secrets.notice ? "\n" + secrets.notice : ""}`, ctx.signal)) return { isError: true, output: "Modifica dei permessi non autorizzata" };
      ctx.signal.throwIfAborted(); savePermissionRules(env, secrets.saved); secrets.keep(); return JSON.stringify({ ...loadPermissionRules(env, ctx.cwd, false), ...(secrets.notice ? { notice: secrets.notice } : {}) });
    },
  }, true);
}
