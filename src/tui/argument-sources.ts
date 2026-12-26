import type { Harness } from "../core/bootstrap.js";
import { modelEfforts } from "../providers/model-effort.js";
import { cachedModelCatalog } from "../providers/models-dev.js";
import type { ArgumentSources, ArgumentValue } from "./argument-suggestions.js";
import { effortDescriptions } from "./effort-labels.js";
import { tr } from "./i18n.js";

export function argumentSources(harness: Harness, models: () => readonly ArgumentValue[]): ArgumentSources {
  return {
    models,
    efforts: () => {
      const resolved = harness.providers.resolve(harness.config.model), descriptions = effortDescriptions();
      const model = resolved ? `${resolved.provider.id}/${resolved.modelId}` : harness.config.model;
      return modelEfforts(model, cachedModelCatalog(harness.env).get(model)).map(level => ({ value: level || "default", description: descriptions[level] }));
    },
    mcp: () => {
      const names = [harness.mcp, harness.plugins?.mcp].flatMap(runtime => runtime ? Object.keys(runtime.configurations()) : []);
      return [...new Set(names)].map(value => ({ value, description: tr("Server MCP", "MCP server") }))
        .concat(names.length ? [{ value: "reconnect all", description: tr("Ricollega tutti i server MCP", "Reconnect all MCP servers") }] : []);
    },
  };
}
