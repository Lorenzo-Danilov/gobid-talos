import { resolve } from "node:path";
import { tr } from "./i18n.js";

function parseArgs(argv: readonly string[]): { flags: Set<string>; values: Map<string, string>; positional: string[] } {
  const flags = new Set<string>(), values = new Map<string, string>(), positional: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i]!;
    if (token === "--filter") { values.set("filter", argv[++i] ?? ""); continue; }
    if (token.startsWith("--")) flags.add(token); else positional.push(token);
  }
  return { flags, values, positional };
}

export async function runPluginDevCommand(argv: readonly string[], write: (text: string) => void, cwd = process.cwd()): Promise<number> {
  const [command, ...rest] = argv;
  const { flags, values, positional } = parseArgs(rest);
  const target = resolve(cwd, positional[0] ?? ".");
  try {
    if (command === "validate") {
      const { validatePlugin, formatValidateReport } = await import("../plugins/plugin-validate.js");
      const report = validatePlugin(target, { strict: flags.has("--strict") });
      write(flags.has("--json") ? JSON.stringify(report, null, 2)
        : formatValidateReport(report, { ok: tr("Plugin valido", "Plugin is valid"), failed: tr("Plugin non valido", "Plugin is not valid") }));
      return report.success ? 0 : 1;
    }
    if (command === "test") {
      const { runPluginTests } = await import("../plugins/plugin-test-runner.js");
      const json = flags.has("--json");
      const results = await runPluginTests(target, { ...(values.get("filter") ? { filter: values.get("filter")! } : {}),
        report: result => { if (!json) write((result.ok ? "ok   " : "FAIL ") + result.file + " > " + result.name + " (" + result.ms + " ms)" + (result.error ? "\n     " + result.error : "")); } });
      const failed = results.filter(result => !result.ok).length;
      if (json) write(JSON.stringify({ success: failed === 0 && results.length > 0, results }, null, 2));
      else if (!results.length) write(tr("Nessun test trovato (*.test.ts, *.test.js)", "No tests found (*.test.ts, *.test.js)"));
      else write(tr("{p0} superati, {p1} falliti", "{p0} passed, {p1} failed", { p0: results.length - failed, p1: failed }));
      return failed === 0 && results.length > 0 ? 0 : 1;
    }
    write(tr("Uso: talos plugin validate [--json] [--strict] <cartella> | talos plugin test [--filter testo] [--json] <cartella>",
      "Usage: talos plugin validate [--json] [--strict] <folder> | talos plugin test [--filter text] [--json] <folder>"));
    return 2;
  } catch (error) {
    write(tr("Errore: {p0}", "Error: {p0}", { p0: (error as Error).message }));
    return 2;
  }
}
