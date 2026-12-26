const POLL_MS = 50;
const loans = new WeakSet<object>();
const dialogs = new WeakMap<object, number>();

function screenOf(control: object): object {
  const key = (control as { readonly screenKey?: object }).screenKey;
  return key ?? control;
}

async function until(ready: () => boolean, signal?: AbortSignal): Promise<void> {
  while (!signal?.aborted && !ready()) await new Promise(resolve => setTimeout(resolve, POLL_MS));
}

export async function withDialog<T>(control: object, signal: AbortSignal | undefined, run: () => Promise<T>): Promise<T> {
  const screen = screenOf(control);
  if (loans.has(screen)) await until(() => !loans.has(screen), signal);
  dialogs.set(screen, (dialogs.get(screen) ?? 0) + 1);
  try { return await run(); } finally { dialogs.set(screen, dialogs.get(screen)! - 1); }
}

export async function withScreenLoan(control: object, signal: AbortSignal, run: () => Promise<void>): Promise<boolean> {
  const screen = screenOf(control);
  await until(() => !loans.has(screen), signal);
  if (signal.aborted) return false;
  loans.add(screen);
  try {
    await until(() => !dialogs.get(screen), signal);
    if (signal.aborted) return false;
    await run();
    return true;
  } finally { loans.delete(screen); }
}
