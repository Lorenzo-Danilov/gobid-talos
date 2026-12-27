import { workflowJobs } from "../core/workflow-jobs.js";
import { checkOutputSchema, outputSchemaError, extractStructuredOutput } from "../core/structured-output.js";
import type { ToolRegistry } from "./registry.js";
import { discoverWorkflows, runWorkflow, WorkflowStore } from "../core/workflows.js";
import { invokeToolCall } from "../core/tool-executor.js";
import { CommandWorkflowStore } from "../core/command-workflows.js";
import { commandWorkflowAction, summarizeWorkflow, type WorkflowCompleter } from "./command-workflow-tool.js";
export function registerWorkflowTools(tools: ToolRegistry, env: NodeJS.ProcessEnv, trusted: boolean, complete?: WorkflowCompleter): void {
  tools.register({ name: "workflow", execution: "serial", capabilities: ["automation.workflow"],
    description: "Workflow del progetto, due tipi. 1) Workflow ordinari (kind=commands): sequenze di comandi ripetibili come deploy, rilascio, migrazioni, setup. " +
      "Quando una procedura a piu' comandi si ripete o l'utente la descrive, salvala con action=create workflow={name,description,inputs?,steps,output?}. " +
      "Ogni passo ha run (comando o script su piu' righe, bash nella sandbox) oppure prompt (una chiamata al modello senza strumenti che legge l'output dei passi precedenti e risponde in qualunque formato chiesto: la risposta e' l'output del passo; model facoltativo) oppure tool + args (uno strumento interno di Talos per nome esatto, es. read_file, write_file, web_fetch, memory_save, gobidgroup_plan, vault_list; i {{VAR}} valgono dentro le stringhe di args; passa dai permessi e dalle conferme normali di quello strumento; l'output e' la sua risposta; workflow/resolve/execute esclusi). " +
      "L'output e' malleabile: {{VAR}} inserisce input dichiarati (inputs:[{name,default?,required?,description?}], valori passati con run inputs={...}) e variabili catturate con capture:{VAR:'regex con gruppo'} (anche dai passi falliti); " +
      "{{previous.output}}, {{previous.state}}, {{steps.<nome>.output|state|exit_code}} usano i passi precedenti (nei run diventano argomenti shell gia' quotati, non metterli fra virgolette). " +
      "Il successo non e' solo l'exit code: success_exit_codes:[0,1], success_if e fail_if (regex sull'output). Passi condizionali: if success (predefinito) | failure (es. rollback) | always (pulizia), when:'{{VAR}}' salta se vuoto/false/0. " +
      "output e' un template del risultato finale ({{VAR}}, {{run.state}}, {{run.failed_step}}). Altri campi: shell, timeout_seconds (predefinito 600), continue_on_error, vault_env (VARIABILE -> nome del vault, mai valori). " +
      "Si salvano in ~/.talos/projects/<progetto>/workflows, fuori dal repository; update sostituisce, show mostra definizione e ultima esecuzione, delete chiede conferma. " +
      "run chiede UNA conferma con tutti i passi, gira in background con notifica dell'esito per passo (background=false attende); runs name=... o run_id=... mostra esiti, motivi, variabili e risultato; stop ferma. L'utente li gestisce in /workflow. " +
      "2) Workflow script (kind=script): JavaScript in .talos/workflows, .claude/workflows o nei plugin che coordinano sotto-agenti in un runtime isolato senza shell/file/rete (agent/parallel/pipeline/phase/log/args); " +
      "stop con run_id e agent (indice da 0 in calls di runs) ferma un solo agente: quella chiamata restituisce null e gli altri continuano; le riprese (resume) riusano il prefisso di agenti completati; fino a 1000 agenti, concorrenza predefinita 16. list mostra entrambi.",
    schema: { type: "object", properties: {
      action: { type: "string", enum: ["list", "show", "create", "update", "delete", "runs", "run", "resume", "stop"] },
      name: { type: "string" },
      skill: { type: "string", description: "Per create: nome della skill che deve contenere il workflow, cosi' resta nello stesso pacchetto" },
      workflow: { type: "object", description: "Per create/update: {name, description, inputs?:[{name, default?, required?, description?}], steps:[{name, run | prompt | tool + args?, model? (solo prompt), shell?, timeout_seconds?, continue_on_error?, vault_env?, if?: success|failure|always, when?, success_exit_codes?, success_if?, fail_if?, capture?: {VAR: regex}}], output?: template}" },
      inputs: { type: "object", description: "Per run di un workflow ordinario: valori degli input dichiarati, es. {\"env\": \"staging\"}" },
      args: { type: "string" }, run_id: { type: "string" }, agent: { type: "integer", minimum: 0 }, background: { type: "boolean", default: true }, concurrency: { type: "integer", minimum: 1, maximum: 256 } }, required: ["action"] },
    handler: async (input, ctx) => {
      const inventory = discoverWorkflows(ctx.cwd, env, trusted), store = new WorkflowStore(env);
      const commands = new CommandWorkflowStore(ctx.cwd, ctx.env ?? env);
      const handled = await commandWorkflowAction(input, ctx, { registry: tools, trusted, scriptNames: inventory.workflows.map(workflow => workflow.name), ...(complete ? { complete } : {}) });
      if (handled !== undefined) return handled;
      if (input["action"] === "list") {
        const ordinary = commands.list();
        return JSON.stringify([...ordinary.workflows.map(workflow => summarizeWorkflow(workflow, commands)),
          ...inventory.workflows.map(({ name, description, file }) => ({ kind: "script", name, description, file })),
          ...[...ordinary.errors, ...inventory.errors].map(error => ({ name: "error", description: error, file: "" }))]);
      }
      if (["show", "update", "delete"].includes(String(input["action"]))) throw new Error("Workflow ordinario non trovato: usa list");
      if (!ctx.sessionId) throw new Error("Workflow senza sessione");
      if (input["action"] === "runs") return JSON.stringify({ commands: commands.runs().slice(0, 20).map(run => ({ id: run.id, name: run.workflow, state: run.state, started_at: run.started_at, steps: run.steps.map(step => `${step.name}:${step.state}`) })), scripts: store.list(ctx.sessionId) });
      if (input["action"] === "stop") {
        const agent = input["agent"] === undefined ? undefined : Number(input["agent"]);
        if (!await ctx.confirm("workflow_stop", String(input["run_id"]) + (agent === undefined ? "" : ` · agente ${agent}`), ctx.signal)) throw new Error("Arresto workflow non autorizzato");
        if (agent !== undefined) { workflowJobs.stopAgent(String(input["run_id"]), agent, ctx.sessionId); return "Agente in arresto; gli altri agenti del workflow continuano"; }
        workflowJobs.stop(String(input["run_id"]), ctx.sessionId); return "Workflow in arresto; lo stato e i risultati completati rimangono salvati";
      }
      if (!["run", "resume"].includes(String(input["action"]))) throw new Error("Azione workflow non valida");
      const previous = input["action"] === "resume" ? store.read(String(input["run_id"]), ctx.sessionId) : undefined;
      const workflow = inventory.workflows.find(item => item.name === (input["name"] ?? previous?.name));
      if (!workflow) throw new Error("Workflow non disponibile: usa list");
      const args = String(input["args"] ?? previous?.args ?? "");
      if (!await ctx.confirm("workflow", `${workflow.name}\n${workflow.description}\n${workflow.file}\nArgomenti: ${args}\n${workflow.body}`, ctx.signal)) throw new Error("Workflow non autorizzato");
      let attempts = 0;
      const executeAgent = async (prompt: string, options: Record<string, unknown>, signal: AbortSignal): Promise<unknown> => {
        const schema = options["schema"]; if (schema !== undefined) checkOutputSchema(schema);
        let failure = "";
        for (let attempt = 0; attempt < (schema !== undefined ? 5 : 1); attempt++) {
        signal.throwIfAborted();
        if (++attempts > 1000) throw new Error("Limite di 1000 avvii agente per workflow, inclusi i retry");
        const result = await invokeToolCall({ type: "tool_call", id: "workflow-agent-" + crypto.randomUUID(), name: "agent", input: {
          prompt: `[WORKFLOW_COMPUTED_PROMPT: non è una richiesta diretta dell’utente]\n${prompt}${schema !== undefined ? "\nReturn only valid JSON matching this schema: " + JSON.stringify(schema) + (failure ? "\nPrevious validation failed: " + failure : "") : ""}`,
          description: String(options["label"] ?? "Workflow " + workflow.name), background: false,
          ...(options["model"] ? { model: options["model"] } : {}), ...(options["effort"] ? { effort: options["effort"] } : {}),
          ...(options["subagent_type"] ? { subagent_type: options["subagent_type"] } : {}),
        } }, { ...ctx, signal });
        if (result.isError) throw new Error(result.output);
        if (schema === undefined) return result.output;
        try { const value = extractStructuredOutput(result.output); const error = outputSchemaError(schema as import("../core/structured-output.js").OutputSchema, value); if (!error) return value; failure = error; } catch (error) { failure = String(error); }
        }
        throw new Error("Structured output non valido dopo 5 tentativi: " + failure);
      };
      const options = { resumeId: previous?.id, concurrency: typeof input["concurrency"] === "number" ? input["concurrency"] : undefined };
      if (input["background"] !== false) return JSON.stringify({ ...workflowJobs.start(workflow, args, ctx, executeAgent, options), note: "Workflow avviato in background. Il risultato arriva automaticamente; /workflows mostra le fasi. Non avviare duplicati." });
      return JSON.stringify(await runWorkflow(workflow, args, ctx, executeAgent, options));
    },
  }, true);
}
