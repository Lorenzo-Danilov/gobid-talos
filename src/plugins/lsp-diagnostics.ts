import { extname, resolve } from "node:path";
import { isInside } from "../core/path-inside.js";
import type { ToolResultPart } from "../core/types.js";
import { recordOrEmpty } from "../core/values.js";
import type { EventOutcome, ExtensionEvents } from "../extensions/types.js";
import type { PluginLsp } from "./lsp.js";

const WAIT_MS = 5000, MAX_SHOWN = 10, MAX_TEXT = 200, MAX_FAILURES = 3;

function problemsOf(data: unknown): readonly string[] {
  const report = recordOrEmpty(data), rows = report["diagnostics"] ?? report["items"];
  return (Array.isArray(rows) ? rows : []).map(recordOrEmpty).filter(row => row["severity"] === undefined || Number(row["severity"]) <= 2).map(row => {
    const start = recordOrEmpty(recordOrEmpty(row["range"])["start"]);
    return `${Number(start["line"] ?? 0) + 1}:${Number(start["character"] ?? 0) + 1} ${row["severity"] === 2 ? "avviso" : "errore"}: ${String(row["message"]).replace(/\s+/g, " ").slice(0, MAX_TEXT)}`;
  });
}

function noted(result: ToolResultPart, text: string): EventOutcome {
  return { result: { ...result, output: result.output + "\n\n" + text, ...(result.content ? { content: [...result.content, { type: "text" as const, text }] } : {}) } };
}

function within<Value>(work: Promise<Value>, signal: AbortSignal): Promise<Value | undefined> {
  return new Promise((done, fail) => {
    const expired = (): void => done(undefined);
    if (signal.aborted) return expired();
    signal.addEventListener("abort", expired, { once: true });
    work.then(done, fail).finally(() => signal.removeEventListener("abort", expired));
  });
}

export function diagnosticsAfterEdit(server: string, client: Pick<PluginLsp, "connect" | "query">, config: Readonly<Record<string, unknown>>, cwd: string, lifetime: AbortSignal, waitMs = WAIT_MS) {
  const languages = recordOrEmpty(config["extensionToLanguage"]), shown = new Map<string, string>();
  let failures = 0;
  return async ({ toolName, input, result, signal }: ExtensionEvents["tool_result"]): Promise<EventOutcome | void> => {
    if (result.isError || failures >= MAX_FAILURES || !["write_file", "edit_file"].includes(toolName) || typeof input?.["path"] !== "string") return;
    const file = resolve(cwd, input["path"]);
    if (!isInside(cwd, file) || !Object.hasOwn(languages, extname(file))) return;
    const limit = AbortSignal.any([lifetime, AbortSignal.timeout(waitMs), ...(signal ? [signal] : [])]);
    try { if (await within(client.connect(lifetime).then(() => true), limit) !== true) return; }
    catch (error) {
      failures += 1;
      return failures === 1 ? noted(result, `[LINGUAGGIO ${server}] controllo non disponibile: ${(error as Error).message}`) : undefined;
    }
    const problems = await client.query("diagnostics", file, 1, 1, "", limit).then(problemsOf, () => undefined);
    if (!problems) return;
    const text = [...problems.slice(0, MAX_SHOWN), ...(problems.length > MAX_SHOWN ? [`... e altre ${problems.length - MAX_SHOWN}`] : [])].join("\n"), before = shown.get(file) ?? "";
    shown.set(file, text);
    if (text && text !== before) return noted(result, `[LINGUAGGIO ${server}] segnalazioni sul file dopo la modifica, alcune possono esserci gia' prima:\n${text}`);
  };
}
