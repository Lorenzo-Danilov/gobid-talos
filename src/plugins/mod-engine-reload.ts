interface Builder { signal: AbortSignal; run(): Promise<unknown> }

export async function rebuildEngineTables(revision: () => number,
  builders: () => readonly (readonly [string, Builder])[], errors: Map<string, string>): Promise<number> {
  await Promise.resolve();
  let before: number;
  do {
    before = revision();
    const batch = builders().filter(([, builder]) => !builder.signal.aborted);
    const results = await Promise.allSettled(batch.map(([, builder]) => Promise.resolve().then(()=>builder.run())));
    results.forEach((result, index) => {
      const [key, builder] = batch[index]!;
      if (builder.signal.aborted) { errors.delete(key); return; }
      if (result.status === 'fulfilled') errors.delete(key);
      else errors.set(key, result.reason instanceof Error ? result.reason.message : String(result.reason));
    });
  } while (before !== revision());
  return before;
}
