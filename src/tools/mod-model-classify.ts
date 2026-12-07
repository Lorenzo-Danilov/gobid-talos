import { randomUUID } from "node:crypto";
import type { Tool } from "../core/types.js";
import type { ProviderRegistry } from "../providers/registry.js";
import { classifierModel } from "../core/mod-model-selection.js";
import { invokeToolCall } from "../core/tool-executor.js";
import { classifyModText } from "../plugins/mod-classify.js";
import {cachedModelCatalog} from '../providers/models-dev.js';

export function modModelClassify(providers: () => ProviderRegistry, current: () => string): Tool {
  return { name: "model_classify", execution: "serial", _meta: { ui: { visibility: ["app"] } },
    description: "Classifica un testo con un modello ausiliario configurato o selezionato per capacità e costo disponibile nel provider corrente; consenso e consumo nativi.",
    schema: { type: "object", properties: { text: { type: "string" }, labels: { type: "array", items: { type: "string" } }, options: { type: "object" } }, required: ["text", "labels"], additionalProperties: false },
    async handler(input, ctx) {
      if (Object.keys(input).some(key => !["text", "labels", "options"].includes(key)) || input.options !== undefined
        && (!input.options || typeof input.options !== "object" || Array.isArray(input.options))) throw new Error("Richiesta model.classify non valida");
      const options = input.options as Record<string, unknown> | undefined ?? {};
      const label = await classifyModText(input.text as string, input.labels as readonly string[], options, async request => {
        const env=ctx.env??process.env;
        const inputTokens=Math.ceil(Buffer.byteLength(String(request.system??'')+'\n'+String(request.prompt??''),'utf8')/2)+64;
        const model = classifierModel(providers(), ctx.modelContext?.model ?? current(), options.model, env.TALOS_MOD_CLASSIFIER_MODEL,
          {catalog:cachedModelCatalog(env),inputTokens,outputTokens:Number(request.max_tokens??128)});
        const result = await invokeToolCall({ type: "tool_call", id: "classifier-" + randomUUID(), name: "model_complete", input: { ...request, model,effort:'',paginate:false } }, ctx);
        if (result.isError) throw new Error(result.output);
        return JSON.parse(result.output) as Record<string, unknown>;
      });
      return JSON.stringify({ ...(label !== undefined ? { label } : {}) });
    } };
}
