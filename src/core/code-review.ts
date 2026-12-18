import { execFile } from "node:child_process";
import { existsSync, openSync, readSync, closeSync, statSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);
export const CODE_REVIEW_FLAGS = ["--include-nits", "--include-pre-existing"] as const;
export const REVIEW_GUIDE_BYTES = 400_000;

export interface CodeReviewRequest { readonly target?: string; readonly includeNits: boolean; readonly includePreExisting: boolean }
export interface ReviewGuide { readonly path: string; readonly text: string; readonly truncated: boolean }

export function parseCodeReviewArgs(args: string): CodeReviewRequest | { readonly error: string } {
  const words = args.trim().split(/\s+/).filter(Boolean);
  const unknown = words.filter(word => word.startsWith("--") && !(CODE_REVIEW_FLAGS as readonly string[]).includes(word));
  if (unknown.length) return { error: `Opzione sconosciuta ${unknown.join(", ")}: valide ${CODE_REVIEW_FLAGS.join(", ")}` };
  const rest = words.filter(word => !word.startsWith("--"));
  if (rest.some(word => word.startsWith("-"))) return { error: `Opzione sconosciuta ${rest.find(word => word.startsWith("-"))}: valide ${CODE_REVIEW_FLAGS.join(", ")}` };
  const target = rest.join(" ");
  return { ...(target ? { target } : {}), includeNits: words.includes("--include-nits"), includePreExisting: words.includes("--include-pre-existing") };
}

export async function reviewChangedFiles(cwd: string, target?: string): Promise<readonly string[]> {
  const git = async (...args: string[]) => (await run("git", args, { cwd, maxBuffer: 8 * 1024 * 1024 })).stdout.split("\n").map(line => line.trim()).filter(Boolean);
  if (target) {
    if (/^\d+$/.test(target)) throw new Error("Per una pull request fai prima il checkout del ramo e indica il confronto, es. origin/main...HEAD");
    return [...new Set(await git("diff", "--name-only", target, "--"))];
  }
  const tracked = await git("diff", "--name-only", "HEAD", "--").catch(() => git("diff", "--name-only", "--cached", "--"));
  return [...new Set([...tracked, ...await git("ls-files", "--others", "--exclude-standard")])];
}

function readGuide(path: string): ReviewGuide {
  const size = statSync(path).size, length = Math.min(size, REVIEW_GUIDE_BYTES), buffer = Buffer.alloc(length);
  const fd = openSync(path, "r");
  try { readSync(fd, buffer, 0, length, 0); } finally { closeSync(fd); }
  return { path, text: buffer.toString("utf8"), truncated: size > REVIEW_GUIDE_BYTES };
}

export function reviewGuides(root: string, files: readonly string[]): readonly ReviewGuide[] {
  const base = resolve(root), folders = new Set<string>([base]);
  for (const file of files) {
    let folder = dirname(resolve(base, file));
    while (folder === base || folder.startsWith(base + sep)) { folders.add(folder); if (folder === base) break; folder = dirname(folder); }
  }
  return [...folders].sort((a, b) => a.length - b.length || a.localeCompare(b))
    .map(folder => join(folder, "REVIEW.md")).filter(path => existsSync(path) && statSync(path).isFile()).map(readGuide)
    .map(guide => ({ ...guide, path: relative(base, guide.path) || "REVIEW.md" }));
}

export function codeReviewPrompt(request: CodeReviewRequest, files: readonly string[], guides: readonly ReviewGuide[]): string {
  const scope = request.target ? `le modifiche di \`git diff ${request.target}\`` : "le modifiche non ancora committate rispetto a HEAD, compresi i file nuovi";
  const lines = [
    `Fai una code review di ${scope}. Leggi i diff e il codice intorno con gli strumenti; non modificare file.`,
    `File cambiati (${files.length}):`, ...files.slice(0, 400).map(file => `- ${file}`), ...(files.length > 400 ? [`- ... e altri ${files.length - 400}`] : []),
    "Cerca bug reali, regressioni, problemi di sicurezza e violazioni delle regole di review qui sotto. Per ogni problema indica file:riga, cosa succede e come correggerlo.",
    "Etichetta [sicurezza] i problemi di sicurezza e [REVIEW.md] quelli che violano una regola di un REVIEW.md, citandone il percorso; un problema senza etichetta e' comunque importante.",
    request.includeNits ? "Includi anche i dettagli minori, etichettati [minore]." : "Ometti i dettagli minori di stile o gusto.",
    request.includePreExisting ? "Includi anche i problemi gia' presenti prima di queste modifiche, etichettati [preesistente]." : "Ignora i problemi che non sono introdotti o peggiorati da queste modifiche.",
    "Se non trovi problemi dillo chiaramente.",
  ];
  if (guides.length) {
    lines.push("", "Regole di review del repository (un REVIEW.md vale per la sua cartella e le sottocartelle; quello piu' vicino al file prevale):");
    for (const guide of guides) lines.push("", `<review_md path="${guide.path}"${guide.truncated ? " truncated=\"true\"" : ""}>`, guide.text.trimEnd(), "</review_md>");
  }
  return lines.join("\n");
}
