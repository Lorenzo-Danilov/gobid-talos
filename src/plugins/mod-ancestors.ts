import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

interface Info { exists: boolean; kind?: string; realPath?: string }
interface Part { path: string; content: string }
const inside = (root: string, path: string) => { const rel = relative(root, path); return rel === "" || rel !== ".." && !rel.startsWith(".." + sep) && !isAbsolute(rel); };

export async function modAncestors(request: Record<string, unknown>, options: {
  cwd: string; roots?: readonly string[]; read(path: string): Promise<string>; stat(path: string): Promise<Info>;
}) {
  const names = request.names;
  if (Object.keys(request).some(key => !["names", "of", "below"].includes(key)) || !Array.isArray(names) || !names.length || names.length > 32
    || names.some(name => typeof name !== "string" || name.length > 512 || !/\.md$/i.test(name) || isAbsolute(name) || /[:\x00-\x1f]/.test(name)
      || name.split(/[/\\]/).some(part => !part || part === ".." || part === "."))
    || [request.of, request.below].some(path => path !== undefined && (typeof path !== "string" || !path || /[\x00-\x1f]/.test(path)))) throw new Error("Richiesta fs.ancestors non valida");
  const end = request.of === undefined ? options.cwd : dirname(resolve(options.cwd, String(request.of)));
  const bound = request.below === undefined ? undefined : resolve(options.cwd, String(request.below));
  if (bound && (!inside(bound, end) || bound === end)) return [];
  const folders: string[] = [];
  for (let dir = end; ; dir = dirname(dir)) {
    if (dir === bound) break;
    if (options.roots === undefined || [options.cwd, ...options.roots].some(root => inside(root, dir))) folders.unshift(dir);
    if (dirname(dir) === dir) break;
    if (folders.length >= 128) throw new Error("Walk fs.ancestors troppo profondo");
  }
  let bytes = 0, files = 0;
  const expand = async (path: string, stack: ReadonlySet<string>, depth: number): Promise<Part[]> => {
    if (depth > 4 || files >= 256) throw new Error("Import fs.ancestors troppo profondo o numeroso");
    const info = await options.stat(path);
    if (!info.exists || info.kind !== "file") return [];
    const canonical = info.realPath ?? resolve(path);
    if (stack.has(canonical)) return [];
    const content = await options.read(path); bytes += Buffer.byteLength(content); files++;
    if (bytes > 1048576) throw new Error("Budget fs.ancestors superato");
    const parts: Part[] = [{ path: canonical, content }], next = new Set([...stack, canonical]);
    let fenced = false;
    for (const line of content.split(/\r?\n/)) {
      if (/^\s*(?:```|~~~)/.test(line)) { fenced = !fenced; continue; }
      if (fenced) continue;
      for (const match of line.matchAll(/(?:^|\s)@((?:\\ |[^\s`"'])+)/g)) {
        const target = resolve(dirname(canonical), match[1]!.replace(/\\ /g, " "));
        parts.push(...await expand(target, next, depth + 1));
      }
    }
    return parts;
  };
  const result: { dir: string; name: string; content: string; parts: readonly Part[] }[] = [];
  for (const dir of folders) for (const name of [...new Set(names)] as string[]) {
    const parts = await expand(join(dir, name), new Set(), 0);
    if (parts.length) result.push({ dir, name, content: parts.map(part => part.content).join("\n\n"), parts });
  }
  return result;
}
