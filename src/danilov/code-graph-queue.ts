export interface DeferredQueue<T> {
  push(key: string, item: T): void;
  flush(): void;
  clear(): void;
  size(): number;
}

export interface DeferredQueueOptions {
  readonly limit: number;
  readonly schedule?: (task: () => void) => void;
}

export function createDeferredQueue<T>(run: (item: T) => void, opts: DeferredQueueOptions): DeferredQueue<T> {
  const pending = new Map<string, T>();
  const schedule = opts.schedule ?? ((task: () => void) => { setImmediate(task); });
  let scheduled = false;

  const runNext = (): void => {
    const next = pending.entries().next();
    if (next.done) return;
    pending.delete(next.value[0]);
    try {
      run(next.value[1]);
    } catch {
    }
  };

  const arm = (): void => {
    if (scheduled || pending.size === 0) return;
    scheduled = true;
    schedule(() => {
      scheduled = false;
      runNext();
      arm();
    });
  };

  return {
    push(key, item) {
      pending.set(key, item);
      while (pending.size > opts.limit) pending.delete(pending.keys().next().value!);
      arm();
    },
    flush() {
      while (pending.size > 0) runNext();
    },
    clear() {
      pending.clear();
    },
    size() {
      return pending.size;
    },
  };
}
