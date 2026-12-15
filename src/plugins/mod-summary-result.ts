import { isString, isRecord } from "../core/values.js";
type Data = Record<string, unknown>;

const isCount = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value >= 0;

const everyItem = (value: unknown, check: (item: unknown) => boolean): boolean => Array.isArray(value) && Array.from(value).every(check);

export function validModSummary(value: unknown): boolean {
  if (!isRecord(value)) return false;
  return isCount(value.totalTokens) && isCount(value.maxTokens) && isCount(value.rawMaxTokens) && isCount(value.percentage)
    && isString(value.model) && ["settings", "model-default"].includes(String(value.autocompactSource))
    && typeof value.isAutoCompactEnabled === "boolean"
    && everyItem(value.categories, row => isRecord(row) && isString(row.name) && isCount(row.tokens) && isString(row.color)
      && ["used", "free", "buffer", "deferred"].includes(String(row.kind)) && typeof row.isDeferred === "boolean")
    && everyItem(value.gridRows, row => everyItem(row, cell => isRecord(cell) && isString(cell.color) && isString(cell.categoryName)
      && isCount(cell.tokens) && isCount(cell.percentage) && typeof cell.isFilled === "boolean"
      && isCount(cell.squareFullness) && cell.squareFullness <= 1))
    && everyItem(value.mcpTools, tool => isRecord(tool) && isString(tool.name) && isString(tool.serverName) && isCount(tool.tokens) && typeof tool.isLoaded === "boolean")
    && everyItem(value.memoryFiles,file=>isRecord(file)&&isString(file.path)&&isString(file.type)&&isCount(file.tokens))
    && everyItem(value.agents,agent=>isRecord(agent)&&isString(agent.agentType)&&isString(agent.source)&&isCount(agent.tokens))
    && (value.apiUsage === null || isRecord(value.apiUsage)
      && ["input_tokens", "output_tokens", "cache_creation_input_tokens", "cache_read_input_tokens"].every(key => isCount(value.apiUsage && (value.apiUsage as Data)[key])));
}
