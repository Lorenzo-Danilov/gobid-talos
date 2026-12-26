const listed = (value: string | undefined): readonly string[] => (value ?? "").split(",").map(name => name.trim()).filter(Boolean);

export function allowedToolNames(env: NodeJS.ProcessEnv): readonly string[] | undefined {
  const names = listed(env["TALOS_TOOLS"]);
  return names.length ? names.filter(name => name !== "none") : undefined;
}

export function toolAllowed(names: readonly string[], tool: string): boolean {
  return names.some(name => name.endsWith("*") ? tool.startsWith(name.slice(0, -1)) : name === tool);
}

export function unknownAllowedTools(env: NodeJS.ProcessEnv, present: readonly string[]): readonly string[] {
  return (allowedToolNames(env) ?? []).filter(name => !name.startsWith("mcp__") && !present.some(tool => toolAllowed([name], tool)));
}
