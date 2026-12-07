export interface Activity {
  readonly id: string;
  readonly label?: string;
  readonly since: number;
  readonly count: number;
}

interface Entry {
  label?: string;
  since: number;
  count: number;
}

const registry = new Map<string, Entry>();

export type EndActivity = () => void;

export function beginActivity(id: string, label?: string): EndActivity {
  const key = id.trim();
  if (!key) return () => {};
  const prev = registry.get(key);
  if (prev) {
    prev.count += 1;
    if (label && !prev.label) prev.label = label;
  } else {
    registry.set(key, { label, since: Date.now(), count: 1 });
  }
  let done = false;
  return () => {
    if (done) return;
    done = true;
    const cur = registry.get(key);
    if (!cur) return;
    cur.count -= 1;
    if (cur.count <= 0) registry.delete(key);
  };
}

export function activeActivity(id: string): Activity | null {
  const e = registry.get(id.trim());
  if (!e || e.count <= 0) return null;
  return { id: id.trim(), label: e.label, since: e.since, count: e.count };
}

export function isActivityActive(id: string): boolean {
  const e = registry.get(id.trim());
  return Boolean(e && e.count > 0);
}

export function activeActivities(): readonly Activity[] {
  const out: Activity[] = [];
  for (const [id, e] of registry) {
    if (e.count > 0) out.push({ id, label: e.label, since: e.since, count: e.count });
  }
  return out;
}

export function __resetActivities(): void {
  registry.clear();
}
