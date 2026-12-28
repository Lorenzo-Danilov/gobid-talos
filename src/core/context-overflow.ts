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
  /prompt too long/i,
  /exceed(?:s|ed)? (?:the )?(?:available |max(?:imum)? |model )?(?:context|token)[ _](?:size|length|window|limit)/i,
  /(?:greater|longer|larger) than (?:the )?(?:model'?s? )?(?:maximum )?context (?:length|window|size)/i,
  /context window exceeds/i,
  /model_context_window_exceeded/i,
  /tokens in request more than max tokens allowed/i,
  /reduce the length of the (?:messages|prompt|input)/i,
];

export function isContextOverflowError(text: string | undefined): boolean {
  if (!text) return false;
  if (/rate.?limit|quota|per minute|tpm\b|429/i.test(text) && !/prompt is too long|context/i.test(text)) return false;
  return OVERFLOW_PATTERNS.some((pattern) => pattern.test(text));
}
