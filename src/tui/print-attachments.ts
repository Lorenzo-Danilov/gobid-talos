import type { Harness } from "../core/bootstrap.js";
import { modMentionGate } from "../core/mod-native-events.js";
import type { ContentPart } from "../core/types.js";
import { ingestPromptAttachments } from "../plugins/mod-prompt-attachments.js";
import { secretKindFor } from "../tools/builtin.js";
import { expandFileMentionsWith, type MentionCandidate } from "./file-mentions.js";
import { isImagePath } from "./images.js";

export interface PrintedRequest { readonly input: string | readonly ContentPart[]; readonly skipped: readonly string[] }

export async function attachPrintedFiles(prompt: string, harness: Pick<Harness, "config" | "fsRoots" | "tools" | "host">, signal: AbortSignal): Promise<PrintedRequest> {
  const ctx = harness.host.currentContext().createToolContext?.(signal), wanted = modMentionGate(harness.tools.middleware, signal);
  const images: ContentPart[] = [], skipped: string[] = [];
  const attach = async (candidate: MentionCandidate): Promise<boolean> => {
    const { file, mention } = candidate;
    if (!ctx || secretKindFor(ctx, file) || !["allow", "none", undefined].includes(ctx.permissionDecision?.({ type: "tool_call", id: "prompt-mention", name: "read_file", input: { path: file } }))) {
      skipped.push(mention.path);
      return false;
    }
    if (!await wanted(candidate)) return false;
    if (!isImagePath(file)) return true;
    try { images.push(...await ingestPromptAttachments([{ type: "image", path: file }], ctx)); } catch { skipped.push(mention.path); }
    return false;
  };
  const text = await expandFileMentionsWith(prompt, harness.config.cwd, harness.fsRoots, attach);
  return { input: images.length ? [{ type: "text", text }, ...images] : text, skipped };
}
