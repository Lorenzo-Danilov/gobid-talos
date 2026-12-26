import { spawn } from "node:child_process";
import { readFile, stat } from "node:fs/promises";
import { basename, extname } from "node:path";
import { prepareSandboxProcess } from "../core/sandbox-network.js";
import { acceptsDocuments, MAX_DOCUMENT_BYTES } from "../core/tool-documents.js";
import type { ToolContext, ToolHandlerOutput } from "../core/types.js";
import { paginate } from "./pagination.js";

const MAX_PDF_BYTES = 100 * 1024 * 1024;
const MAX_ATTACHED_PAGES = 100;
const MAX_TEXT_PAGES = 20;
const MAX_TEXT_BYTES = 4 * 1024 * 1024;
const TIMEOUT_MS = 30_000;

export interface PdfRun { readonly missing: boolean; readonly ok: boolean; readonly stdout: string; readonly stderr: string }
export type PdfRunner = (command: "pdftotext" | "pdfinfo", args: readonly string[], file: string, ctx: ToolContext) => Promise<PdfRun>;
interface PageRange { readonly first: number; readonly last: number }

export const isPdfPath = (path: string): boolean => extname(path).toLowerCase() === ".pdf";

export function parsePages(value: unknown): PageRange | string | undefined {
  if (value === undefined || value === "") return undefined;
  const match = /^\s*(\d{1,6})\s*(?:-\s*(\d{1,6})\s*)?$/.exec(String(value)), first = Number(match?.[1]), last = Number(match?.[2] ?? match?.[1]);
  if (!match || first < 1 || last < first) return 'pages non valido: usa una pagina ("3") o un intervallo ("1-5")';
  return last - first >= MAX_TEXT_PAGES ? `troppe pagine: massimo ${MAX_TEXT_PAGES} per lettura, per esempio pages="${first}-${first + MAX_TEXT_PAGES - 1}"` : { first, last };
}

export const runPdfCommand: PdfRunner = async (command, args, file, ctx) => {
  const sandbox = await prepareSandboxProcess(command, args, ctx, { readOnlyPaths: [file] });
  try {
    return await new Promise<PdfRun>(resolve => {
      let stdout = "", stderr = "";
      const child = spawn(sandbox.command, [...sandbox.args], { cwd: ctx.cwd, env: sandbox.env, windowsHide: true, stdio: ["ignore", "pipe", "pipe", ...sandbox.extraFds] });
      const stop = () => { child.kill("SIGKILL"); }, timer = setTimeout(stop, TIMEOUT_MS);
      const end = (result: Partial<PdfRun>) => { clearTimeout(timer); ctx.signal.removeEventListener("abort", stop); resolve({ missing: false, ok: false, stdout, stderr, ...result }); };
      child.stdout!.setEncoding("utf8").on("data", (chunk: string) => { stdout += chunk; if (stdout.length > MAX_TEXT_BYTES) stop(); });
      child.stderr!.setEncoding("utf8").on("data", (chunk: string) => { if (stderr.length < 2_000) stderr += chunk; });
      child.on("error", error => end({ missing: (error as NodeJS.ErrnoException).code === "ENOENT", stderr: error.message }));
      child.on("close", code => end({ ok: code === 0, missing: code !== 0 && /(?:execvp|exec)[^\n]*No such file/i.test(stderr) }));
      ctx.signal.addEventListener("abort", stop, { once: true });
      if (ctx.signal.aborted) stop();
    });
  } finally { sandbox.cleanup(); }
};

function countPages(info: string, bytes: Buffer | undefined): number | undefined {
  const listed = Number(/^Pages:\s+(\d+)/m.exec(info)?.[1] ?? 0);
  return listed || (bytes?.toString("latin1").match(/\/Type\s*\/Page(?![A-Za-z])/g)?.length || undefined);
}

export async function readPdf(file: string, shown: string, input: Record<string, unknown>, ctx: ToolContext, run: PdfRunner = runPdfCommand): Promise<string | ToolHandlerOutput | undefined> {
  const fail = (output: string): ToolHandlerOutput => ({ output: `errore lettura: ${output}`, isError: true });
  const range = parsePages(input["pages"]), size = (await stat(file)).size;
  if (typeof range === "string") return fail(range);
  if (size > MAX_PDF_BYTES) return fail(`PDF troppo grande (${Math.round(size / 1024 / 1024)} MB, massimo ${MAX_PDF_BYTES / 1024 / 1024} MB)`);
  const bytes = await readFile(file);
  if (!bytes.subarray(0, 1024).includes("%PDF-")) return undefined;
  const pages = countPages((await run("pdfinfo", [file], file, ctx)).stdout, bytes), total = pages ? `${pages} pagine` : "pagine non contate";
  ctx.signal.throwIfAborted();
  const attachable = size <= MAX_DOCUMENT_BYTES && (pages ?? 1) <= MAX_ATTACHED_PAGES && acceptsDocuments(ctx.modelContext?.model, ctx.env);
  const attach = (note = ""): ToolHandlerOutput => ({ output: `PDF ${shown} (${total}, ${Math.max(1, Math.round(size / 1024))} KB): allegato per intero a questo risultato${note}`,
    documents: [{ type: "attachment", kind: "document", mime: "application/pdf", data: bytes.toString("base64"), filename: basename(file), ...(pages ? { pages } : {}) }] });
  if (!range && attachable) return attach();
  const { first, last } = range ?? { first: 1, last: MAX_TEXT_PAGES };
  if (pages && first > pages) return fail(`${shown} ha ${total}: la pagina ${first} non c'e'`);
  const text = await run("pdftotext", ["-layout", "-enc", "UTF-8", "-f", String(first), "-l", String(last), file, "-"], file, ctx);
  ctx.signal.throwIfAborted();
  if (text.missing) return attachable ? attach(". Per leggere solo alcune pagine serve pdftotext (pacchetto poppler-utils)")
    : fail(`per leggere il testo di un PDF serve pdftotext, che qui non c'e' (pacchetto poppler-utils), e ${acceptsDocuments(ctx.modelContext?.model, ctx.env) ? "questo file e' troppo grande per allegarlo" : "il modello attuale non riceve i PDF come allegato"}. Dillo all'utente`);
  if (!text.ok && !text.stdout) return fail(`pdftotext non ha letto ${shown}: ${text.stderr.trim().split("\n")[0]?.slice(0, 300) || "nessun dettaglio"}`);
  const end = Math.min(last, pages ?? last), body = text.stdout.replace(/\f/g, "\n--- fine pagina ---\n").trim();
  if (!body.replace(/--- fine pagina ---/g, "").trim()) return attachable ? attach(". Le pagine chieste non contengono testo: guardale nell'allegato") : `PDF ${shown} (${total}): le pagine ${first}-${end} non contengono testo, forse sono scansioni`;
  const more = pages && end < pages ? `\n[continua con pages="${end + 1}-${Math.min(pages, end + MAX_TEXT_PAGES)}"]` : "";
  return paginate(`PDF ${shown} (${total}), testo delle pagine ${first}-${end}:\n\n${body}`, "testo del PDF", ctx) + more;
}
