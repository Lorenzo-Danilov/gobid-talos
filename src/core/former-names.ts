const FORMER_TOOL = /^gobidgroup(?=[_*])/, FORMER_THEME = /^gobidgroup-(?=(?:dark|light|white|lime|acqua|dark-blue|amethyst|copper|rose)$)/;
const FORMER_TOOL_IN_TEXT = /\bgobidgroup_(?=(?:plan|mark|status|note|skill|addtasks|addrooms|vision)\b)/g;
const WRAPPERS: ReadonlySet<string> = new Set(["execute", "tool_invoke", "resolve", "tool_describe"]);

export const FORMER_POLICY_VENDOR = "GobidGroup";
export const FORMER_BANNER = "gobidgroup-terminal";
export const FORMER_AUTOMATION_FLOW = "gobidgroup.com/automationFlow";

export const currentToolName = (name: string): string => name.replace(FORMER_TOOL, "danilov");
export const currentThemeName = (name: string): string => name.replace(FORMER_THEME, "danilov-");
export const currentToolPattern = (pattern: string): string => pattern.replace(/gobidgroup/g, "(?:gobidgroup|danilov)");

export function currentCall<T extends { readonly name: string; readonly input?: unknown }>(call: T): T {
  const name = currentToolName(call.name), text = WRAPPERS.has(name) ? JSON.stringify(call.input) ?? "" : "";
  const renamed = text.replace(FORMER_TOOL_IN_TEXT, "danilov_");
  return name === call.name && renamed === text ? call : { ...call, name, ...(renamed === text ? {} : { input: JSON.parse(renamed) as unknown }) };
}

export function currentMessage<T extends { readonly content: readonly unknown[] }>(message: T): T {
  if (!Array.isArray(message.content)) return message;
  let changed = false;
  const content = message.content.map((part: unknown) => {
    const call = part as { readonly type?: unknown; readonly name?: unknown; readonly input?: unknown } | null;
    if (call?.type !== "tool_call" || typeof call.name !== "string") return part;
    const next = currentCall(call as { readonly name: string; readonly input?: unknown });
    changed ||= next !== call;
    return next;
  });
  return changed ? { ...message, content } : message;
}
