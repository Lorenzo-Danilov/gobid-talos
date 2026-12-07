const LIMIT = 4 * 1024 * 1024;

export function validateStoreObservation(value: unknown): void {
  if (value === undefined) return;
  let nodes = 0, bytes = 0;
  const active = new Set<object>();
  const invalid = (): never => { throw new Error('Risultato store.get non valido: richiesti dati JSON entro i limiti'); };
  const add = (amount: number) => { bytes += amount; if (bytes > LIMIT) invalid(); };
  const text = (value: string) => { if (Buffer.byteLength(value) > LIMIT) invalid(); add(Buffer.byteLength(JSON.stringify(value))); };
  const visit = (item: unknown, depth: number): void => {
    if (++nodes > 200000 || depth > 128) invalid();
    if (item === null) { add(4); return; }
    if (typeof item === 'boolean') { add(item ? 4 : 5); return; }
    if (typeof item === 'string') { text(item); return; }
    if (typeof item === 'number') { if (!Number.isFinite(item)) invalid(); add(String(item).length); return; }
    if (!item || typeof item !== 'object' || active.has(item)) invalid();
    const object = item as object, array = Array.isArray(object), prototype = Object.getPrototypeOf(object);
    if (array ? prototype !== Array.prototype : prototype !== Object.prototype && prototype !== null) invalid();
    if (Object.getOwnPropertySymbols(object).length) invalid();
    const keys = Object.getOwnPropertyNames(object);
    if (keys.length > 200001 || array && keys.length !== (object as unknown[]).length + 1) invalid();
    const length = array ? (object as unknown[]).length : keys.length;
    add(2 + Math.max(0, length - 1));
    active.add(object);
    try {
      for (const key of keys) {
        if (array && key === 'length') continue;
        if (array && (!/^(?:0|[1-9]\d*)$/.test(key) || Number(key) >= (object as unknown[]).length)) invalid();
        if (!array) { text(key); add(1); }
        const descriptor = Object.getOwnPropertyDescriptor(object, key);
        if (!descriptor || !descriptor.enumerable || !Object.hasOwn(descriptor, 'value')) invalid();
        visit(descriptor!.value, depth + 1);
      }
    } finally { active.delete(object); }
  };
  visit(value, 0);
  if (Buffer.byteLength(JSON.stringify(value)) > LIMIT) invalid();
}
