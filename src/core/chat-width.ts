export const MIN_CHAT_WIDTH = 40;
const CHOICES = [80, 100, 120, 140, 160];

export function parseChatWidth(value: unknown): number | undefined {
  const text = String(value ?? "").trim().toLowerCase();
  if (text === "auto" || text === "off" || text === "0") return 0;
  return /^\d{1,4}$/.test(text) ? Math.max(MIN_CHAT_WIDTH, Number(text)) : undefined;
}

export const chatWidthLabel = (value: number | undefined): string => value ? String(value) : "auto";

export function chatWidthChoices(current: number | undefined): readonly string[] {
  return ["auto", ...[...new Set([...CHOICES, ...(current ? [current] : [])])].sort((a, b) => a - b).map(String)];
}

export function limitedWidth(available: number, limit: number | undefined): number {
  return limit ? Math.min(available, limit) : available;
}
