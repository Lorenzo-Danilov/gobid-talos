const BRACKET_MARKER = /\[(\/?)((?:TALOS|UNTRUSTED|HOOK|CTX|CAPSULE|EVIDENCE|VIBE_MODE|CONTEXT_FABRIC|CONTROL_LANE)[A-Za-z0-9_:.\/-]*)\]/g;
const TAG_MARKER = /<(\/?)((?:system|untrusted|talos)[A-Za-z0-9_-]*)((?:\s[^<>]*)?)>/gi;

// eslint-disable-next-line no-misleading-character-class
const INVISIBLE = /[\u00AD\u180E\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]|\uDB40[\uDC00-\uDC7F]/g;

export function neutralizeHostMarkers(text: string): string {
  if (!text) return text;
  return text
    .replace(BRACKET_MARKER, (_match, slash: string, name: string) => `\u27E6${slash}${name}\u27E7`)
    .replace(TAG_MARKER, (_match, slash: string, name: string, rest: string) => `\u2039${slash}${name}${rest}\u203A`);
}

export function stripInvisible(text: string): string {
  return text ? text.replace(INVISIBLE, "") : text;
}

export function untrustedPromptText(text: string): string {
  return neutralizeHostMarkers(stripInvisible(text));
}
