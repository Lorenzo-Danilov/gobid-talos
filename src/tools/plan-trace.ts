const PLAN_TOOLS: ReadonlySet<string> = new Set(["gobidgroup_plan", "gobidgroup_mark"]);
const TRACE_ROW = /^(?:\[[^\]\n]+\] T\d+ 0x[0-9a-f]+ -> \w+ \(|gruppo ")/i;
const ATTACHED_BODIES = /\n(?:skill abbinate|file pre-caricati)/;

export function planTraceRows(tool: string, output: string): readonly string[] {
  return PLAN_TOOLS.has(tool) ? output.split(ATTACHED_BODIES)[0]!.split("\n").filter(row => TRACE_ROW.test(row)) : [];
}

export function planTraceOf(result: { readonly structuredContent?: Readonly<Record<string, unknown>> }): string | undefined {
  const rows = result.structuredContent?.["planTrace"];
  return Array.isArray(rows) ? rows.filter((row): row is string => typeof row === "string").join("\n") : undefined;
}
