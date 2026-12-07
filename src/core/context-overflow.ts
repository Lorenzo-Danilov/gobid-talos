const OVERFLOW_PATTERNS: readonly RegExp[] = [
  /prompt is too long/i,
  /input is too long/i,
  /context[_ ]length[_ ]exceeded/i,
  /maximum context length/i,
  /exceeds? (?:the )?(?:model'?s? )?(?:maximum )?context (?:window|length|limit)/i,
  /too many (?:input )?tokens/i,
  /request too large for model/i,
  /input tokens? exceeds?/i,
  /input token count.*exceeds the maximum number of tokens/i,
  /prompt_too_long/i,
];

export function isContextOverflowError(text: string | undefined): boolean {
  if (!text) return false;
  if (/rate.?limit|quota|per minute|tpm\b|429/i.test(text) && !/prompt is too long|context/i.test(text)) return false;
  return OVERFLOW_PATTERNS.some((pattern) => pattern.test(text));
}
