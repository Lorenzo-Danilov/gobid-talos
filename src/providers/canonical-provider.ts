export function canonicalProviderId(providerId: string): string {
  if (providerId === "claude-code") return "anthropic";
  if (providerId === "chatgpt") return "openai";
  if (providerId === "gemini-cli") return "google";
  return providerId;
}
