let seen: Map<unknown, unknown> | undefined;

export function readPass<T>(run: () => T): T {
  if (seen) return run();
  seen = new Map();
  try { return run(); } finally { seen = undefined; }
}

export function oncePerPass<T>(key: unknown, read: () => T): T {
  if (!seen) return read();
  if (!seen.has(key)) seen.set(key, read());
  return seen.get(key) as T;
}
