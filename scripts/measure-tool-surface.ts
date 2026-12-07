import { createToolRegistry } from "../src/core/bootstrap.js";
import { estimateTokens, estimateToolDefinitionTokens } from "../src/core/compaction.js";
import { COMPACT_TOOL_GUIDANCE } from "../src/tools/capabilities.js";

const profiles: [string, Record<string, string>][] = [
  ["cli-compact", {}], ["cli-standard", { TALOS_TOOL_PROFILE: "standard" }],
  ["cli-full", { TALOS_DEFER_TOOLS: "0" }],
];
const measurements = profiles.map(([profile, env]) => {
  const tools = createToolRegistry(env);
  const defs = tools.defs();
  const wire = defs.map(tool => ({ type: "function", function: {
    name: tool.name, description: tool.description, parameters: tool.inputSchema,
  } }));
  const schemaTokens = estimateToolDefinitionTokens(defs);
  const protocolGuidanceTokens = tools.compact ? estimateTokens(COMPACT_TOOL_GUIDANCE) : 0;
  return { profile, direct: defs.length, deferred: tools.catalog().length, total: tools.names().length,
    wireBytes: Buffer.byteLength(JSON.stringify(wire)), estimatedSchemaTokens: schemaTokens,
    estimatedProtocolGuidanceTokens: protocolGuidanceTokens,
    estimatedSurfaceAndGuidanceTokens: schemaTokens + protocolGuidanceTokens,
    names: defs.map(tool => tool.name) };
});
console.log(JSON.stringify({ measuredAt: new Date().toISOString(),
  scope: "Builtin definitions in the common function envelope plus compact guidance. Excludes base prompt, discovery, output, host adapters and provider usage.",
  measurements }, null, 2));
