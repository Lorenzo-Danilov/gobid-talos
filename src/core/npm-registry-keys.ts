export interface RegistryKey {
  readonly keyid: string;
  readonly key: string;
  readonly expires: string | null;
}

export const NPM_REGISTRY_KEYS: readonly RegistryKey[] = [
  {
    keyid: "SHA256:DhQ8wR5APBvFHLF/+Tc+AYvPOdTpcIDqOhxsBHRwC7U",
    key: "MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEY6Ya7W++7aUPzvMTrezH6Ycx3c+HOKYCcNGybJZSCJq/fd7Qa8uuAKtdIkUQtQiEKERhAmE5lMMJhP8OkDOa2g==",
    expires: null,
  },
];

export function pinnedRegistryKey(candidate: { keyid?: unknown; key?: unknown } | null | undefined, pinned: readonly RegistryKey[], now: number): boolean {
  return pinned.some(entry => entry.keyid === candidate?.keyid && entry.key === candidate?.key
    && (entry.expires === null || Date.parse(entry.expires) > now));
}
