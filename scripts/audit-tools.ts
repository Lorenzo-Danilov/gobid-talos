import { createHash } from "node:crypto";
import { createToolRegistry } from "../src/core/bootstrap.js";
import { estimateToolDefinitionTokens } from "../src/core/compaction.js";
import type { Tool, ToolDef } from "../src/core/types.js";
import type { ExtensionApi } from "../src/extensions/types.js";
import type { ExtensionHost } from "../src/extensions/loader.js";
import { registerExtensionTools } from "../src/extensions/ext-tools.js";
import { ToolRegistry } from "../src/tools/registry.js";
import { LEGACY_DISCOVERY_TOOL_NAMES } from "../src/tools/discovery.js";

interface ToolFamily { readonly family: string; readonly source: string; readonly tools: readonly (ToolDef | Tool)[] }

function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value && typeof value === "object") return `{${Object.entries(value).sort(([a], [b]) => a.localeCompare(b))
    .map(([key, item]) => `${JSON.stringify(key)}:${stableJson(item)}`).join(",")}}`;
  return JSON.stringify(value) ?? "null";
}

function schemaOf(tool: ToolDef | Tool) { return tool.inputSchema ?? tool.schema ?? {}; }
function fingerprint(value: unknown): string { return createHash("sha256").update(stableJson(value)).digest("hex").slice(0, 16); }
function wireShape(tool: ToolDef | Tool) {
  return { type: "function", function: { name: tool.name, description: tool.description, parameters: schemaOf(tool) } };
}

function profile(name: string, env: NodeJS.ProcessEnv) {
  const tools = createToolRegistry(env);
  return {
    name, registered: tools.names().length, direct: tools.defs().length, deferred: tools.catalog().length,
    estimatedInputTokens: estimateToolDefinitionTokens(tools.defs()),
    serializedBytes: Buffer.byteLength(JSON.stringify(tools.defs().map(wireShape))),
    legacySdkEstimate: Math.ceil(JSON.stringify(tools.defs()).length / 4),
    directNames: tools.defs().map((tool) => tool.name),
  };
}

const args = process.argv.slice(2);
if (args.some((arg) => arg !== "--json")) throw new Error("Usage: bun run scripts/audit-tools.ts [--json]");

const cli = createToolRegistry({});
const groups: ToolFamily[] = [{ family: "core", source: "src/tools + bootstrap", tools: cli.names().map((name) => cli.get(name)!) }];
const management = new ToolRegistry();
registerExtensionTools(management, {} as ExtensionHost);
groups.push({ family: "extension-management", source: "src/extensions/ext-tools.ts", tools: management.names().map((name) => management.get(name)!) });

for (const source of ["example.ts", "background-run.ts", "self-improve-deep.ts", "vision/index.ts"]) {
  const tools: Tool[] = [];
  const api = {
    registerTool: (tool: Tool) => tools.push(tool), registerCommand: () => {}, onSystemPrompt: () => {}, log: () => {},
  } as unknown as ExtensionApi;
  const extension = await import(`../.talos/extensions/${source}`);
  await extension.default(api);
  groups.push({ family: "bundled-extension", source: `.talos/extensions/${source}`, tools });
}

const rows = groups.flatMap((group) => group.tools.map((tool) => ({
  name: tool.name, family: group.family, source: group.source,
  cliDirect: group.family === "core" ? !cli.isDeferred(tool.name) : null,
  estimatedInputTokens: estimateToolDefinitionTokens([tool as ToolDef]),
  serializedBytes: Buffer.byteLength(JSON.stringify(wireShape(tool))),
  inputSchemaBytes: Buffer.byteLength(JSON.stringify(schemaOf(tool))),
  descriptionChars: tool.description.length,
  schemaFingerprint: fingerprint(schemaOf(tool)),
  execution: tool.execution ?? "serial",
  description: tool.description,
}))).sort((a, b) => a.name.localeCompare(b.name));

const sameSchemas = new Map<string, string[]>();
for (const row of rows) {
  const names = sameSchemas.get(row.schemaFingerprint) ?? [];
  names.push(row.name); sameSchemas.set(row.schemaFingerprint, names);
}
const profiles = [profile("cli", {}), profile("cli-all", { TALOS_DEFER_TOOLS: "0" })];
const all = createToolRegistry({ TALOS_DEFER_TOOLS: "0" });
const legacyDefs = [...LEGACY_DISCOVERY_TOOL_NAMES].map((name) => all.get(name)!);
const report = {
  format: 1,
  method: "Local definitions only; no handlers, model calls or usage history. Input tokens estimate JSON characters/4 using the OpenAI function envelope, with one input schema. Similar schemas are candidates for review, not proof of redundant behavior.",
  coverage: {
    core: cli.names().length, extensionManagement: management.names().length,
    bundledExtensions: groups.filter((group) => group.family === "bundled-extension").reduce((sum, group) => sum + group.tools.length, 0),
    note: "Local capability factories, not the inventory of a running session. User selection and external MCP alter the actual set. Global extensions and live MCP catalogs excluded.",
  },
  profiles,
  compatibilitySchemasRemovedFromInitialPrompt: {
    names: legacyDefs.map((tool) => tool.name), estimatedInputTokens: estimateToolDefinitionTokens(legacyDefs),
    serializedBytes: Buffer.byteLength(JSON.stringify(legacyDefs.map(wireShape))),
  },
  similarInputSchemas: [...sameSchemas.values()].filter((names) => names.length > 1),
  tools: rows,
};

if (args.includes("--json")) process.stdout.write(JSON.stringify(report, null, 2) + "\n");
else {
  console.log(JSON.stringify({ coverage: report.coverage, profiles: report.profiles,
    compatibilitySchemasRemovedFromInitialPrompt: report.compatibilitySchemasRemovedFromInitialPrompt }, null, 2));
  console.log("Largest definitions (estimated input tokens):");
  for (const row of [...rows].sort((a, b) => b.estimatedInputTokens - a.estimatedInputTokens).slice(0, 15)) {
    console.log(`${row.estimatedInputTokens}\t${row.name}\t${row.source}`);
  }
}
