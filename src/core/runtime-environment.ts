const complete = new WeakSet<object>(), workers = new WeakSet<object>();
const removals = new WeakMap<object, ReadonlySet<string>>();
const views = new WeakMap<object, { base: NodeJS.ProcessEnv; patch: NodeJS.ProcessEnv }>();

function removedNames(env: NodeJS.ProcessEnv): Set<string> {
  const view = views.get(env);
  const deleted = view ? removedNames(view.base) : new Set(removals.get(env));
  if (view) for (const key of Object.keys(view.patch)) deleted.delete(key);
  return deleted;
}

export function runtimeEnvironmentView(base: NodeJS.ProcessEnv, patch: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  patch = { ...patch };
  const view = new Proxy(Object.create(null) as NodeJS.ProcessEnv, {
    get: (_target, key) => Object.hasOwn(patch, key) ? Reflect.get(patch, key) : Reflect.get(base, key),
    ownKeys: () => [...new Set([...Reflect.ownKeys(base), ...Reflect.ownKeys(patch)])],
    getOwnPropertyDescriptor: (_target, key) => Object.hasOwn(patch, key) || Object.hasOwn(base, key)
      ? { value: Object.hasOwn(patch, key) ? Reflect.get(patch, key) : Reflect.get(base, key), enumerable: true, configurable: true, writable: false } : undefined,
    set: () => false, defineProperty: () => false, deleteProperty: () => false,
  });
  views.set(view, { base, patch });
  if (complete.has(base)) complete.add(view);
  if (workers.has(base)) workers.add(view);
  return view;
}

export function isReadonlyEnvironment(env: NodeJS.ProcessEnv): boolean { return views.has(env); }

export function cloneRuntimeEnvironment(base: NodeJS.ProcessEnv, patch: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  const next: NodeJS.ProcessEnv = { ...base, ...patch };
  const deleted = removedNames(base);
  for (const key of Object.keys(patch)) deleted.delete(key);
  if (deleted.size) removals.set(next, deleted);
  if (complete.has(base)) complete.add(next);
  if (workers.has(base)) workers.add(next);
  return next;
}

export function processEnvironment(base: NodeJS.ProcessEnv | undefined = undefined, patch: NodeJS.ProcessEnv = {}, isolated = false): NodeJS.ProcessEnv {
  base ??= isolated ? {} : process.env;
  const next = cloneRuntimeEnvironment(isolated || complete.has(base) ? base : { ...process.env, ...base }, patch);
  for (const key of removedNames(base)) if (!Object.hasOwn(patch, key)) delete next[key];
  complete.add(next);
  if (workers.has(base)) workers.add(next);
  return next;
}

export function createWorkerEnvironment(base: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const next = processEnvironment(base); workers.add(next); return next;
}

export function isWorkerEnvironment(env: NodeJS.ProcessEnv | undefined): boolean { return Boolean(env && workers.has(env)); }

export function updateRuntimeEnvironment(env: NodeJS.ProcessEnv, name: string, value: string | undefined): void {
  if (views.has(env)) throw new Error("Vista ambiente di sola lettura");
  const deleted = new Set(removals.get(env));
  if (value === undefined) { delete env[name]; deleted.add(name); }
  else {
    if (Object.hasOwn(env, name)) Object.defineProperty(env, name, { value });
    else Object.defineProperty(env, name, { value, writable: true, configurable: true, enumerable: true });
    deleted.delete(name);
  }
  removals.set(env, deleted);
}
