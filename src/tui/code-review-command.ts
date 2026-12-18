import { codeReviewPrompt, parseCodeReviewArgs, reviewChangedFiles, reviewGuides } from "../core/code-review.js";
import { tr } from "./i18n.js";

export async function codeReviewInput(args: string, cwd: string): Promise<{ readonly input: string } | { readonly error: string }> {
  const request = parseCodeReviewArgs(args);
  if ("error" in request) return { error: tr("/code-review: {detail}", "/code-review: {detail}", { detail: request.error }) };
  let files: readonly string[];
  try { files = await reviewChangedFiles(cwd, request.target); }
  catch (error) { return { error: tr("/code-review: impossibile leggere le modifiche ({detail})", "/code-review: cannot read the changes ({detail})", { detail: ((error as Error).message.split("\n")[0] ?? "").slice(0, 200) }) }; }
  if (!files.length) return { error: tr("/code-review: nessuna modifica da esaminare", "/code-review: no changes to review") };
  return { input: codeReviewPrompt(request, files, reviewGuides(cwd, files)) };
}
