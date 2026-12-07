import type { OAuthCreds } from "./oauth-store.js";

export function liveOAuthCredentials(read: () => OAuthCreds | null) {
  let observed = JSON.stringify(read());
  return {
    changed(): OAuthCreds | null | undefined {
      const current = read(), stamp = JSON.stringify(current);
      if (stamp === observed) return undefined;
      observed = stamp;
      return current;
    },
    acknowledge(): void { observed = JSON.stringify(read()); },
  };
}
