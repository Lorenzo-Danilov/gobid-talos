export type Effort = "" | "none" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max";

const READONLY_TOOLS: ReadonlySet<string> = new Set([
  "read_file", "list_dir", "glob", "grep", "recall", "web_fetch",
  "tool_search", "resolve", "skill_search", "output_page", "bash_output",
]);

export function effectiveToolName(name: string, input?: Record<string, unknown>): string {
  if (name === "execute") {
    const target = input?.["mode"] === "call" ? input["tool"] : undefined;
    return typeof target === "string" && target.trim() ? target.trim() : name;
  }
  if (name !== "tool_invoke") return name;
  const target = input?.["name"];
  return typeof target === "string" && target.trim() ? target.trim() : name;
}

export function effectiveToolInput(name: string, input?: Record<string, unknown>): Readonly<Record<string, unknown>> | undefined {
  if (effectiveToolName(name, input) === name) return input ?? {};
  const args = input?.["args"];
  return typeof args === "object" && args !== null && !Array.isArray(args) ? args as Record<string, unknown> : undefined;
}

export function effortRoutingEnabled(env: NodeJS.ProcessEnv, providerId = ""): boolean {
  if (providerId === "anthropic" || providerId === "claude-code") return false;
  const v = (env["TALOS_EFFORT_ROUTING"] ?? "").trim().toLowerCase();
  return !(v === "0" || v === "off" || v === "false" || v === "no");
}

export function isRoutineBatch(toolNames: readonly string[], hadError: boolean): boolean {
  return !hadError && toolNames.length > 0 && toolNames.every((n) => READONLY_TOOLS.has(n));
}

export function routeEffort(base: Effort, turn: number, routine: boolean, enabled: boolean): Effort {
  if (!enabled || turn === 0 || !routine) return base;
  if (base === "max" || base === "xhigh" || base === "high" || base === "medium") return "low";
  return base;
}
