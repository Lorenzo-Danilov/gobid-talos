export function cleanConversationTitle(value: unknown): string {
  return typeof value === "string" ? value.replace(/[\x00-\x1f\x7f]/g, " ").replace(/\s+/g, " ").trim().slice(0, 160) : "";
}
export function humanConversationTitle(value: unknown): string {
  if (typeof value !== "string") return "";
  let text = value.replace(/<(system-reminder|local-command-caveat|environment_context|artifact-content-authored-by-others|user_instructions)\b[^>]*>[\s\S]*?<\/\1>/gi, "").trim();
  if (/^(?:This session is being continued|This is a continuation|<\/?(?:system|local-command|command-|artifact-content|environment_context|user_instructions)|#\s*AGENTS\.md|\[Request interrupted)/i.test(text)) return "";
  text = text.replace(/^(?:\[Image\s*#?\d+\]\s*)+/i, "");
  return cleanConversationTitle(text);
}
export function conversationTitleMetadata(row: Record<string, unknown>): { title: string; priority: number } | undefined {
  const type = row["type"];
  const value = type === "custom-title" ? row["customTitle"] : type === "ai-title" ? row["aiTitle"] : type === "summary" ? row["summary"] : undefined;
  const title = cleanConversationTitle(value);
  return title ? { title, priority: type === "custom-title" ? 4 : type === "ai-title" ? 3 : 2 } : undefined;
}
