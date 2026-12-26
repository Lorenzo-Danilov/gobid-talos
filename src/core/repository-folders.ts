import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";

const MAX_DEPTH = 20;

export function repositoryParents(cwd: string, home = homedir()): readonly string[] {
  const parents: string[] = [];
  for (let folder = resolve(cwd); parents.length < MAX_DEPTH; folder = dirname(folder)) {
    if (existsSync(join(folder, ".git"))) return parents.filter(path => path !== resolve(home)).reverse();
    if (dirname(folder) === folder) return [];
    parents.push(dirname(folder));
  }
  return [];
}
