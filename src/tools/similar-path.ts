import { access, readdir } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { plain } from "./edit-match.js";

const comparable = (name: string): string => plain(name.normalize("NFC")).replace(/ +/g, " ");
const exists = (path: string): Promise<boolean> => access(path).then(() => true, () => false);

export async function similarPath(absolute: string, asked: string, visible?: (path: string) => boolean): Promise<string | undefined> {
  if (await exists(absolute)) return undefined;
  const folder = dirname(absolute), name = basename(absolute), shown = asked.slice(0, asked.length - name.length);
  if (!asked.endsWith(name)) return undefined;
  const names = await readdir(folder).catch(() => []);
  const mention = join(absolute.slice(0, absolute.length - asked.length), asked.slice(1));
  if (/^@[^/\\]/.test(asked) && absolute.endsWith(asked) && await exists(mention) && (!visible || visible(mention))) return asked.slice(1);
  const same = names.filter(item => comparable(item) === comparable(name) && (!visible || visible(join(folder, item))));
  return same.length === 1 ? shown + same[0]! : undefined;
}
