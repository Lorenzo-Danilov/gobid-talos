import { lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { containsSecret } from "../core/secrets.js";
import type { Tool, ToolContext } from "../core/types.js";

export const INSTRUCTIONS_TOOL = "project_instructions";
export const INSTRUCTIONS_FILE = "AGENTS.md";
const MAX_LENGTH = 32_000, MAX_REASON = 1_000, MAX_LINE = 4_000;
const HIDDEN = /[\x00-\x08\x0b-\x1f\x7f]|\p{Cf}/u;

function currentText(ctx: ToolContext): string | undefined {
  const file = join(ctx.cwd, INSTRUCTIONS_FILE);
  try {
    if (!lstatSync(file).isFile()) throw new Error(`${INSTRUCTIONS_FILE} non e' un file normale: modificalo a mano`);
    return readFileSync(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}

export function changedLines(before: string, after: string): string {
  const old = before.replace(/\r\n/g, "\n").trimEnd().split("\n"), next = after.trimEnd().split("\n"), shared = Math.min(old.length, next.length);
  let start = 0, end = 0;
  while (start < shared && old[start] === next[start]) start += 1;
  while (end < shared - start && old.at(-1 - end) === next.at(-1 - end)) end += 1;
  return [...old.slice(start, old.length - end).map(line => "- " + line), ...next.slice(start, next.length - end).map(line => "+ " + line)].join("\n");
}

const fail = (output: string) => ({ isError: true, output });

export const projectInstructionsTool: Tool = {
  name: INSTRUCTIONS_TOOL,
  execution: "serial",
  description: "Propone all'utente il testo completo di AGENTS.md, le istruzioni del progetto che Talos legge a ogni avvio. Mostra le differenze e scrive solo dopo una conferma esplicita, in ogni modalita'. "
    + "content e' il file intero: parti da quello attuale e conserva cio' che non cambia. reason spiega in una o due frasi cosa cambia.",
  schema: {
    type: "object",
    properties: {
      path: { type: "string", enum: [INSTRUCTIONS_FILE] },
      content: { type: "string", maxLength: MAX_LENGTH },
      reason: { type: "string", maxLength: MAX_REASON },
    },
    required: ["path", "content", "reason"],
  },
  handler: async (input, ctx) => {
    if (ctx.kingdom) return fail("Solo l'agente principale puo' proporre le istruzioni del progetto: riferisci a lui la proposta.");
    if (input["path"] !== INSTRUCTIONS_FILE) return fail(`Si puo' proporre solo ${INSTRUCTIONS_FILE}`);
    const text = String(input["content"] ?? "").replace(/\r\n/g, "\n").trimEnd() + "\n", reason = String(input["reason"] ?? "").replace(/\s+/g, " ").trim().slice(0, MAX_REASON);
    if (!text.trim() || !reason) return fail("Servono il testo completo e il motivo della modifica.");
    if (text.length > MAX_LENGTH) return fail(`Testo troppo lungo: al massimo ${MAX_LENGTH} caratteri. Tieni solo cio' che serve in ogni richiesta.`);
    if (text.split("\n").some(line => line.length > MAX_LINE)) return fail(`Righe troppo lunghe: al massimo ${MAX_LINE} caratteri.`);
    if (HIDDEN.test(text)) return fail("Il testo contiene caratteri invisibili: toglili.");
    if (containsSecret(text)) return fail("Il testo contiene qualcosa che sembra una chiave o una password: toglila, nelle istruzioni non deve comparire.");
    const writer = ctx.tools?.get("write_file");
    if (!writer) return fail("La scrittura dei file non e' disponibile in questa sessione.");
    try {
      const before = currentText(ctx);
      if (before?.trimEnd() === text.trimEnd()) return `${INSTRUCTIONS_FILE} e' gia' cosi': nessuna modifica.`;
      const shown = before === undefined ? text : changedLines(before, text);
      if (!await ctx.confirm("permission_rule_ask", `${before === undefined ? "Crea" : "Aggiorna"} ${INSTRUCTIONS_FILE}\n${reason}\n\n${shown}`, ctx.signal)) return fail("L'utente non ha accettato la proposta: non scrivere il file in altri modi. Chiedi cosa cambiare.");
      ctx.signal.throwIfAborted();
      if (currentText(ctx) !== before) return fail(`${INSTRUCTIONS_FILE} e' cambiato durante la conferma: rileggilo e prepara una nuova proposta.`);
      const written = await writer.handler({ path: INSTRUCTIONS_FILE, content: text }, { ...ctx, confirm: async action => action === "write_file" });
      return typeof written === "object" && written !== null && "isError" in written && written.isError ? written
        : `${INSTRUCTIONS_FILE} ${before === undefined ? "creato" : "aggiornato"}. Vale dalla prossima chat aperta in questo progetto.`;
    } catch (error) { return fail((error as Error).message); }
  },
};
