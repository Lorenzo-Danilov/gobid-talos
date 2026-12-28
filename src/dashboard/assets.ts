import { existsSync, readFileSync, readdirSync } from "node:fs";
import { extname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { nativeRuntime } from "../distribution/native-runtime.js";

export interface Asset { readonly body: Buffer; readonly type: string; readonly fixed: boolean }
export interface Assets { find(path: string): Asset | undefined }

const TYPES: Readonly<Record<string, string>> = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".txt": "text/plain; charset=utf-8",
  ".json": "application/json; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png", ".ico": "image/x-icon", ".woff2": "font/woff2", ".woff": "font/woff",
};

function assets(names: ReadonlySet<string>, read: (name: string) => Buffer): Assets {
  const nameOf = (path: string): string | undefined => {
    let name: string;
    try { name = decodeURIComponent(path).replace(/^\/+|\/+$/g, ""); } catch { return undefined; }
    return [name || "index.html", name + ".html"].find(candidate => names.has(candidate));
  };
  return {
    find: path => {
      const name = nameOf(path);
      return name ? { body: read(name), type: TYPES[extname(name)] ?? "application/octet-stream", fixed: name.startsWith("_next/static/") } : undefined;
    },
  };
}

export function loadAssets(folder?: string): Assets | undefined {
  const embedded = folder ? undefined : nativeRuntime()?.resources["dashboard"];
  if (embedded) {
    const files = JSON.parse(embedded) as Readonly<Record<string, string>>;
    return assets(new Set(Object.keys(files)), name => Buffer.from(files[name]!, "base64"));
  }
  const root = folder ?? fileURLToPath(new URL("../../dist/dashboard-app/", import.meta.url));
  if (!existsSync(join(root, "index.html"))) return undefined;
  const scan = (): Assets => {
    const names = readdirSync(root, { recursive: true, withFileTypes: true }).filter(entry => entry.isFile()).map(entry => relative(root, join(entry.parentPath ?? entry.path, entry.name)).split(sep).join("/"));
    return assets(new Set(names), name => readFileSync(join(root, name)));
  };
  let current = scan();
  const rescanned = (path: string): Asset | undefined => {
    try { current = scan(); return current.find(path); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined; throw error; }
  };
  return {
    find: path => {
      try { return current.find(path) ?? rescanned(path); }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; return rescanned(path); }
    },
  };
}
