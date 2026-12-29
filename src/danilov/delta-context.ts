export interface DeltaInput {
  readonly stable: string;
  readonly previousStableHash?: string | null;
  readonly delta: string;
}

export interface DeltaResult {
  readonly stableHash: string;
  readonly stableChanged: boolean;
  readonly emit: string;
}

export function hashText(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}

export function computeDelta(input: DeltaInput): DeltaResult {
  const stableHash = hashText(input.stable);
  const stableChanged = !input.previousStableHash || input.previousStableHash !== stableHash;

  const delta = input.delta.trim();
  if (stableChanged) {
    const emit = [input.stable.trim(), delta].filter(Boolean).join("\n\n");
    return { stableHash, stableChanged: true, emit };
  }

  const ref = `[CTX:STABLE_REF]\n@stabile[invariato]: hash=${stableHash}  [ contesto stabile gia' noto dal turno precedente ]`;
  const emit = [ref, delta].filter(Boolean).join("\n\n");
  return { stableHash, stableChanged: false, emit };
}
