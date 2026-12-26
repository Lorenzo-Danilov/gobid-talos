export function parseUpdateVersion(value: unknown): { version: string; core: readonly bigint[]; prerelease: boolean } | null {
  if (typeof value !== "string" || value.length > 128) return null;
  const match = /^v?((0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?)$/.exec(value);
  if (!match || match[0] !== value) return null;
  if (match[5]?.split(".").some(part => /^0\d+$/.test(part))) return null;
  return { version: match[1]!, core: [BigInt(match[2]!), BigInt(match[3]!), BigInt(match[4]!)], prerelease: Boolean(match[5]) };
}

export function compareVersions(a: string, b: string): number {
  const left = parseUpdateVersion(a)?.core ?? [], right = parseUpdateVersion(b)?.core ?? [];
  for (let index = 0; index < 3; index++) { const x = left[index] ?? 0n, y = right[index] ?? 0n; if (x !== y) return x > y ? 1 : -1; }
  return 0;
}
