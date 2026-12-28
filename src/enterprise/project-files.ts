import { closeSync, openSync, readdirSync, realpathSync, statSync } from "node:fs";
import { basename, join, relative, resolve, sep } from "node:path";
import { readAt } from "../core/fs-checks.js";
import { isInside } from "../core/path-inside.js";
import { EnterpriseError } from "./errors.js";
import { withoutSecrets } from "./hidden-values.js";
import { optionalText, requiredText, type OperationInput, type Operations } from "./operation.js";
import { placeOf } from "./projects.js";

const PROJECT = { project: "id da memory.projects" }, MOST_BYTES = 256 * 1024, MOST_ENTRIES = 2000;
const PRIVATE = /^(?:\.env(?:\..*)?|\.git|\.ssh|\.npmrc|\.netrc|\.pgpass|id_(?:rsa|dsa|ecdsa|ed25519).*|credentials.*|secrets?\..*|.*\.(?:pem|key|p12|pfx|keystore))$/i;

function placeInside(input: OperationInput, env: NodeJS.ProcessEnv, path: string): { readonly root: string; readonly full: string } {
  requiredText(input, "project");
  const root = realpathSync(placeOf(input, env).folder), asked = resolve(root, path);
  let full: string;
  try { full = realpathSync(asked); }
  catch { throw new EnterpriseError(`percorso sconosciuto: ${path}`, "not_found"); }
  if (!isInside(root, asked) || !isInside(root, full)) throw new EnterpriseError("il percorso esce dalla cartella del progetto", "forbidden");
  if ([asked, full].some(item => relative(root, item).split(sep).some(part => PRIVATE.test(part)))) throw new EnterpriseError("questo file e' riservato e non si legge da qui", "forbidden");
  return { root, full };
}

export const projectFileOperations: Operations = {
  "project.files": { write: false, about: "File e cartelle di un progetto; quelli riservati sono esclusi", fields: { ...PROJECT, folder: "cartella dentro il progetto, facoltativa" }, run: (input, env) => {
    const { root, full } = placeInside(input, env, optionalText(input, "folder") ?? ".");
    if (!statSync(full).isDirectory()) throw new EnterpriseError("non e' una cartella");
    const all = readdirSync(full, { withFileTypes: true }).filter(entry => (entry.isFile() || entry.isDirectory()) && !PRIVATE.test(entry.name));
    const entries = all.map(entry => ({ name: entry.name, folder: entry.isDirectory() })).sort((first, second) => Number(second.folder) - Number(first.folder) || first.name.localeCompare(second.name));
    return { folder: relative(root, full).split(sep).join("/"), entries: entries.slice(0, MOST_ENTRIES), total: entries.length };
  } },
  "project.file": { write: false, about: "Testo di un file del progetto, fino a 256 KB", fields: { ...PROJECT, path: "percorso dentro il progetto" }, run: (input, env) => {
    const { root, full } = placeInside(input, env, requiredText(input, "path")), info = statSync(full);
    if (!info.isFile()) throw new EnterpriseError("non e' un file");
    const buffer = Buffer.alloc(Math.min(info.size, MOST_BYTES)), file = openSync(full, "r");
    let read: number;
    try { read = readAt(file, buffer, 0); } finally { closeSync(file); }
    const found = buffer.subarray(0, read), binary = found.includes(0);
    return withoutSecrets({ name: basename(full), path: relative(root, full).split(sep).join("/"), size: info.size, changedAt: info.mtimeMs, binary, cut: info.size > MOST_BYTES, content: binary ? "" : found.toString("utf8") });
  } },
};
