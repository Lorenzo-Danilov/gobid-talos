import type { PiConfig } from "./config.js";

const FIXED: ReadonlySet<string> = new Set(["cwd", "sessionDir", "roomStoreId", "planStoreId", "roomNamespace"]);

export function revertedConfig(before: PiConfig, refused: PiConfig, now: PiConfig): PiConfig | undefined {
  const keys = (Object.keys(refused) as (keyof PiConfig)[]).filter(key => !FIXED.has(key) && before[key] !== refused[key] && now[key] === refused[key]);
  return keys.length ? { ...now, ...Object.fromEntries(keys.map(key => [key, before[key]])) } : undefined;
}
