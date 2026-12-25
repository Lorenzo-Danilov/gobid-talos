import { isAbsolute, relative, sep } from "node:path";

export function isInside(root: string, path: string): boolean {
  const rel = relative(root, path);
  return rel === "" || rel !== ".." && !rel.startsWith(".." + sep) && !isAbsolute(rel);
}

export function relForward(root: string, path: string): string {
  return (relative(root, path) || path).split(/[\\/]/).join("/");
}

export function cleanRelPath(path: string): string {
  return path.replace(/\\/g, "/").replace(/^\.\//, "");
}

export function sharedPathDepth(a: string, b: string): number {
  const x = a.split("/"), y = b.split("/");
  let depth = 0;
  while (depth < x.length && depth < y.length && x[depth] === y[depth]) depth++;
  return depth;
}

export function insideStrict(root: string, path: string): boolean {
  const rel = relative(root, path);
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}
