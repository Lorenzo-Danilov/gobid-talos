import {existsSync, lstatSync, realpathSync, statSync} from "node:fs";
import {mkdir} from "node:fs/promises";
import {dirname, isAbsolute, relative, resolve, sep} from "node:path";

export function canonicalWriteTarget(path: string): string {
  if (existsSync(path) && lstatSync(path).isSymbolicLink()) throw new Error("Scrittura tramite symlink non supportata");
  if (existsSync(path) && statSync(path).isDirectory()) throw new Error("La destinazione della scrittura è una cartella: " + path + "; manca il nome del file");
  let parent = dirname(path);
  while (!existsSync(parent) && dirname(parent) !== parent) parent = dirname(parent);
  return existsSync(path) ? realpathSync(path) : resolve(realpathSync(parent), relative(parent, path));
}
function canonicalReadTarget(path: string): string {
  if (existsSync(path)) return realpathSync(path);
  let ancestor = dirname(path);
  while (!existsSync(ancestor) && dirname(ancestor) !== ancestor) ancestor = dirname(ancestor);
  return resolve(realpathSync(ancestor), relative(ancestor, path));
}
export function blockWritesOutsideWorkspace(env: NodeJS.ProcessEnv): boolean {
  return /^(1|true|yes|on)$/i.test((env["TALOS_BLOCK_WRITES_OUTSIDE_WORKSPACE"] ?? "").trim());
}
export function blockReadsOutsideWorkspace(env: NodeJS.ProcessEnv): boolean {
  return /^(1|true|yes|on)$/i.test((env["TALOS_BLOCK_READS_OUTSIDE_WORKSPACE"] ?? "").trim());
}
const within = (root: string, target: string): boolean => {
  const rel = relative(root, target); return rel === "" || rel !== ".." && !rel.startsWith(".." + sep) && !isAbsolute(rel);
};
export class WorkspaceWriteConsent {
  private readonly pending = new Map<string, Promise<void>>();
  private readonly denied = new Set<string>();
  private tail: Promise<unknown> = Promise.resolve();
  constructor(private readonly options: {
    mode?: "read" | "write";
    roots(): readonly string[];
    check(path: string): void;
    approve(directory: string, file: string, signal: AbortSignal): Promise<boolean>;
    grant(directory: string, signal: AbortSignal): Promise<void>;
    refuseOutside?(): boolean;
  }) {}
  private allowed(path: string): boolean {
    return this.options.roots().some(root => existsSync(root) && within(realpathSync(root), path));
  }
  async ensure(path: string, signal: AbortSignal, revalidate: () => void = () => {}, outsideRoots = false): Promise<void> {
    signal.throwIfAborted();
    const canonical = this.options.mode === "read" ? canonicalReadTarget : canonicalWriteTarget;
    const target = canonical(path);
    let directory = this.options.mode === "read" && existsSync(target) && statSync(target).isDirectory() ? target : dirname(target);
    if (this.options.mode === "read") while (!existsSync(directory) && dirname(directory) !== directory) directory = dirname(directory);
    this.options.check(path); if (path !== target) this.options.check(target);
    if (!outsideRoots && this.allowed(target)) return;
    if (this.options.refuseOutside?.()) throw new Error(this.options.mode === "read"
      ? "Lettura fuori dalle cartelle del workspace bloccata (TALOS_BLOCK_READS_OUTSIDE_WORKSPACE): " + target
      : "Scrittura fuori dalle cartelle del workspace bloccata (TALOS_BLOCK_WRITES_OUTSIDE_WORKSPACE): " + target);
    const key = outsideRoots ? "outside:" + directory : directory;
    let pending = this.pending.get(key);
    if (!pending) {
      pending = this.tail.then(async () => {
        signal.throwIfAborted(); revalidate();
        if (!outsideRoots && this.allowed(target)) return;
        if ([...this.denied].some(root => within(root, directory))) throw new Error("Accesso esterno non autorizzato: " + directory);
        if (!await this.options.approve(directory, target, signal)) {
          this.denied.add(directory); throw new Error("Accesso esterno rifiutato dall’utente: " + directory);
        }
        signal.throwIfAborted(); revalidate();
        if (canonical(path) !== target) throw new Error("Percorso cambiato durante la conferma; rileggi e riprova");
        this.options.check(path); this.options.check(target);
        if (this.options.mode !== "read") await mkdir(directory, {recursive: true});
        signal.throwIfAborted();
        if (realpathSync(directory) !== directory || canonical(path) !== target) throw new Error("Directory cambiata durante la conferma");
        revalidate(); await this.options.grant(directory, signal);
      });
      this.pending.set(key, pending); this.tail = pending.catch(() => {});
    }
    await pending; signal.throwIfAborted(); revalidate();
    if (canonical(path) !== target || !this.allowed(target)) throw new Error("Percorso non più autorizzato; rileggi e riprova");
  }
}
