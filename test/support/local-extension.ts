import { existsSync } from "node:fs";

type Extension = (api: unknown) => unknown;

export function localExtension(name: string): (() => Promise<Extension>) | undefined {
  const file = ["ts", "js"].map(type => new URL(`../../.talos/extensions/${name}.${type}`, import.meta.url)).find(url => existsSync(url));
  return file && (async () => (await import(file.href) as { default: Extension }).default);
}
