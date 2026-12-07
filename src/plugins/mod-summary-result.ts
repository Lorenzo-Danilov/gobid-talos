type Data = Record<string, unknown>;
const record = (value: unknown): value is Data => value !== null && typeof value === "object" && !Array.isArray(value);
const number = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value >= 0;
const string = (value: unknown) => typeof value === "string";
const list = (value: unknown, check: (item: unknown) => boolean): boolean => Array.isArray(value) && Array.from(value).every(check);

export function validModSummary(value: unknown): boolean {
  if (!record(value)) return false;
  return number(value.totalTokens) && number(value.maxTokens) && number(value.rawMaxTokens) && number(value.percentage)
    && string(value.model) && ["settings", "model-default"].includes(String(value.autocompactSource))
    && typeof value.isAutoCompactEnabled === "boolean"
    && list(value.categories, row => record(row) && string(row.name) && number(row.tokens) && string(row.color)
      && ["used", "free", "buffer", "deferred"].includes(String(row.kind)) && typeof row.isDeferred === "boolean")
    && list(value.gridRows, row => list(row, cell => record(cell) && string(cell.color) && string(cell.categoryName)
      && number(cell.tokens) && number(cell.percentage) && typeof cell.isFilled === "boolean"
      && number(cell.squareFullness) && cell.squareFullness <= 1))
    && list(value.mcpTools, tool => record(tool) && string(tool.name) && string(tool.serverName) && number(tool.tokens) && typeof tool.isLoaded === "boolean")
    && list(value.memoryFiles,file=>record(file)&&string(file.path)&&string(file.type)&&number(file.tokens))
    && list(value.agents,agent=>record(agent)&&string(agent.agentType)&&string(agent.source)&&number(agent.tokens))
    && (value.apiUsage === null || record(value.apiUsage)
      && ["input_tokens", "output_tokens", "cache_creation_input_tokens", "cache_read_input_tokens"].every(key => number(value.apiUsage && (value.apiUsage as Data)[key])));
}
