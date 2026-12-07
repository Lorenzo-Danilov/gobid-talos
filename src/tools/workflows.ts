import { workflowJobs } from "../core/workflow-jobs.js";
import { checkOutputSchema, outputSchemaError, extractStructuredOutput } from "../core/structured-output.js";
import type { ToolRegistry } from "./registry.js";
import { discoverWorkflows, runWorkflow, WorkflowStore } from "../core/workflows.js";
import { invokeToolCall } from "../core/tool-executor.js";
export function registerWorkflowTools(tools: ToolRegistry, env: NodeJS.ProcessEnv, trusted: boolean): void {
  tools.register({ name: "workflow", execution: "serial", capabilities: ["automation.workflow"],
    description: "Elenca ed esegue workflow JavaScript salvati in .talos/workflows, .claude/workflows o nei plugin. Runtime OS isolato, nessun accesso diretto a shell/file/rete, agent/parallel/pipeline/phase/log/args. Richiede consenso. Le riprese riusano il prefisso di agenti completati; al primo cambiamento rieseguono il seguito. list/runs/run/resume/stop; background predefinito true, false attende; fino a 1000 agenti, concorrenza predefinita 16.",
    schema: { type: "object", properties: { action: { type: "string", enum: ["list", "runs", "run", "resume", "stop"] }, name: { type: "string" }, args: { type: "string" }, run_id: { type: "string" }, background: { type: "boolean", default: true }, concurrency: { type: "integer", minimum: 1, maximum: 256 } }, required: ["action"] },
    handler: async (input, ctx) => {
      const inventory = discoverWorkflows(ctx.cwd, env, trusted), store = new WorkflowStore(env);
      if (input["action"] === "list") return JSON.stringify(inventory.workflows.map(({ name, description, file }) => ({ name, description, file })).concat(inventory.errors.map(error => ({ name: "error", description: error, file: "" }))));
      if (!ctx.sessionId) throw new Error("Workflow senza sessione");
      if (input["action"] === "runs") return JSON.stringify(store.list(ctx.sessionId));
      if (input["action"] === "stop") {
        if (!await ctx.confirm("workflow_stop", String(input["run_id"]), ctx.signal)) throw new Error("Arresto workflow non autorizzato");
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
