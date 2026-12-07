import { watch, realpathSync, statSync, type FSWatcher } from "node:fs";
import { isAbsolute, relative, dirname, basename, resolve } from "node:path";
import { runtimeEvents } from "../core/runtime-events.js";
import type { HookHost } from "./scoped.js";
import type { EventOutcome } from "../extensions/types.js";

export class SessionStartEffects {
  private readonly watches = new Map<string, { watcher: FSWatcher; timer?: ReturnType<typeof setTimeout> }>();
  private closed = false;
  private allowed(path: string): boolean { return [this.opts.cwd(), ...this.opts.roots()].some(root => { const rel = relative(realpathSync.native(root), path); return rel === "" || !rel.startsWith("..") && !isAbsolute(rel); }); }
  revalidate(): void { for (const path of this.watches.keys()) { try { if (!this.allowed(path)) this.remove(path); } catch { this.remove(path); } } }
  constructor(private readonly opts: { cwd(): string; roots(): readonly string[]; session(): string; empty(): boolean; reloadSkills(): void; host: HookHost }) {}
  async apply(result: EventOutcome, context: Record<string, unknown>, signal: AbortSignal): Promise<void> {
    signal.throwIfAborted();
    if (this.closed) throw new Error("Sessione hook chiusa");
    if (context.session_id !== this.opts.session()) throw new Error("Effetti SessionStart del worker richiedono un host dedicato");
    const settings = result.sessionStart; if (!settings) return;
    const paths = (settings.watchPaths ?? []).map(path => {
      if (!isAbsolute(path)) throw new Error("watchPaths richiede percorsi assoluti");
      let canonical: string;
      try { canonical = realpathSync.native(path); } catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; canonical = resolve(realpathSync.native(dirname(path)), basename(path)); }
      if (!this.allowed(canonical)) throw new Error("Watch fuori dalle directory autorizzate");
      return canonical;
    });
    const replacing = context.source === "cwd_changed" && settings.watchPaths !== undefined;
    if (new Set([...(replacing ? [] : this.watches.keys()), ...paths]).size > 64) throw new Error("Massimo 64 percorsi osservati nella sessione");
    const staged = new Map<string, { watcher: FSWatcher; timer?: ReturnType<typeof setTimeout> }>();
    try {
      for (const path of paths) {
        if (this.watches.has(path) || staged.has(path)) continue;
        const session = this.opts.session();
        let directory = false; try { directory = statSync(path).isDirectory(); } catch { }
        const entry: { watcher: FSWatcher; timer?: ReturnType<typeof setTimeout> } = { watcher: watch(directory ? path : dirname(path), { persistent: false }, (event, filename) => {
          if (!directory && filename?.toString() !== basename(path)) return;
          if (entry.timer) clearTimeout(entry.timer);
          entry.timer = setTimeout(() => {
            if (this.closed || session !== this.opts.session()) return;
            this.revalidate(); if (!this.watches.has(path)) return;
            const changed = directory && filename ? resolve(path, filename.toString()) : path;
            void this.opts.host.emit("lifecycle", { event: "FileChanged", data: { path: changed, file_path: changed, filename: basename(changed), change_type: event, matcher: basename(changed), session_id: session } })
              .catch(error => runtimeEvents.publish(session, "hook", { event: "FileChanged", error: String(error) }));
          }, 50); entry.timer.unref();
        }) };
        entry.watcher.on("error", error => { runtimeEvents.publish(session, "hook", { event: "FileChanged", path, error: String(error) }); if (this.watches.get(path) === entry) this.remove(path); });
        staged.set(path, entry);
      }
      signal.throwIfAborted();
    } catch (error) {
      for (const entry of staged.values()) { entry.watcher.close(); if (entry.timer) clearTimeout(entry.timer); }
      throw error;
    }
    if (replacing) for (const path of this.watches.keys()) if (!paths.includes(path)) this.remove(path);
    for (const [path, entry] of staged) this.watches.set(path, entry);
    if (settings.reloadSkills) this.opts.reloadSkills();
    if (settings.initialUserMessage && this.opts.empty() && ["startup", "resume", "fork"].includes(String(context.source)))
      runtimeEvents.publish(this.opts.session(), "hook", { event: "SessionStart", initialUserMessage: settings.initialUserMessage });
  }
  private remove(path: string): void { const entry = this.watches.get(path); if (!entry) return; entry.watcher.close(); if (entry.timer) clearTimeout(entry.timer); this.watches.delete(path); }
  reset(): void { for (const path of [...this.watches.keys()]) this.remove(path); }
  close(): void { this.closed = true; this.reset(); }
}
