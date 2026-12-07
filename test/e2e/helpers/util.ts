export function uniqueEmail(prefix = "e2e"): string {
  const rnd = Math.random().toString(36).slice(2, 10);
  return `${prefix}-${Date.now()}-${rnd}@e2e.gobidgroup.test`;
}

export const E2E_ENABLED = process.env.E2E === "1" || process.env.E2E === "true";

export function skipUnlessE2E(t: { skip: (reason?: string) => void }): boolean {
  if (!E2E_ENABLED) {
    t.skip("E2E disabilitato (imposta E2E=1 con backend+cowork montati)");
    return true;
  }
  return false;
}
