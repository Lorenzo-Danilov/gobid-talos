import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { join, dirname } from "node:path";

export interface ExtensionSetting {
  enabled: boolean;
  options: Record<string, unknown>;
}

type SettingsMap = Record<string, ExtensionSetting>;

export class ExtensionSettingsStore {
  private cache: SettingsMap;

  private constructor(
    private readonly file: string,
    initial: SettingsMap,
  ) {
    this.cache = initial;
  }

  static open(cwd: string): ExtensionSettingsStore {
    return this.openDirectory(join(cwd, ".talos"));
  }

  static openDirectory(directory: string): ExtensionSettingsStore {
    const file = join(directory, "extensions-settings.json");
    let data: SettingsMap = {};
    if (existsSync(file)) {
      try {
        const raw = JSON.parse(readFileSync(file, "utf8")) as unknown;
        if (raw && typeof raw === "object") data = normalizeSettings(raw as Record<string, unknown>);
      } catch {
        data = {};
      }
    }
    return new ExtensionSettingsStore(file, data);
  }

  get(id: string): ExtensionSetting {
    return this.cache[id] ?? { enabled: true, options: {} };
  }

  isEnabled(id: string): boolean {
    return this.get(id).enabled;
  }

  options(id: string): Record<string, unknown> {
    return { ...this.get(id).options };
  }

  all(): SettingsMap {
    const out: SettingsMap = {};
    for (const [k, v] of Object.entries(this.cache)) out[k] = { enabled: v.enabled, options: { ...v.options } };
    return out;
  }

  setEnabled(id: string, enabled: boolean): void {
    const cur = this.get(id);
    this.cache = { ...this.cache, [id]: { ...cur, enabled } };
    this.persist();
  }

  setOption(id: string, key: string, value: unknown): void {
    const cur = this.get(id);
    const options = { ...cur.options };
    if (value === undefined) delete options[key];
    else options[key] = value;
    this.cache = { ...this.cache, [id]: { ...cur, options } };
    this.persist();
  }

  setOptions(id: string, options: Record<string, unknown>): void {
    const cur = this.get(id);
    this.cache = { ...this.cache, [id]: { ...cur, options: { ...options } } };
    this.persist();
  }

  private persist(): void {
    const dir = dirname(this.file);
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
    writeFileSync(this.file, JSON.stringify(this.cache, null, 2) + "\n", "utf8");
  }
}

function normalizeSettings(raw: Record<string, unknown>): SettingsMap {
  const out: SettingsMap = {};
  for (const [id, v] of Object.entries(raw)) {
    if (!v || typeof v !== "object") continue;
    const rec = v as Record<string, unknown>;
    out[id] = {
      enabled: rec.enabled !== false,
      options: rec.options && typeof rec.options === "object" ? (rec.options as Record<string, unknown>) : {},
    };
  }
  return out;
}
