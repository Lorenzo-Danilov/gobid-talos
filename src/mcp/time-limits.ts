export interface McpTimeLimits {
  readonly startupTimeout?: number;
  readonly timeout?: number;
}

const SHORTEST_MS = 100;
const LONGEST_MS = 24 * 60 * 60_000;
export const MCP_STARTUP_MS = 10_000;

function limit(value: unknown, name: string): number | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) throw new Error(`${name} deve essere un numero maggiore di zero`);
  return Math.round(Math.min(LONGEST_MS, Math.max(SHORTEST_MS, value)));
}

const seconds = (value: unknown): unknown => typeof value === "number" ? value * 1000 : value;

export function mcpTimeLimits(item: Readonly<Record<string, unknown>>): McpTimeLimits {
  const startupTimeout = limit(item["startupTimeout"] ?? item["startup_timeout_ms"] ?? seconds(item["startup_timeout_sec"]), "startupTimeout");
  const timeout = limit(item["timeout"] ?? seconds(item["tool_timeout_sec"]), "timeout");
  return { ...(startupTimeout !== undefined ? { startupTimeout } : {}), ...(timeout !== undefined ? { timeout } : {}) };
}

export const startupExpired = (error: unknown): boolean => error instanceof Error && (error.name === "TimeoutError" || /scadut[ao]|non ricevuto/.test(error.message));
