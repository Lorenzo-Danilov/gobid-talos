import { createHash } from "node:crypto";

export const COPY_CODE_HREF = "talos-copy:";
const MAX_BLOCKS = 300;
const blocks = new Map<string, string>();

export function copyCodeHref(code: string): string {
  const key = createHash("sha256").update(code).digest("hex").slice(0, 20);
  blocks.delete(key);
  blocks.set(key, code);
  if (blocks.size > MAX_BLOCKS) blocks.delete(blocks.keys().next().value!);
  return COPY_CODE_HREF + key;
}

export function copiedCode(href: string): string | undefined {
  return href.startsWith(COPY_CODE_HREF) ? blocks.get(href.slice(COPY_CODE_HREF.length)) : undefined;
}

export function codeBlocks(markdown: string): readonly string[] {
  const out: string[] = [];
  let open: string[] | null = null;
  for (const line of markdown.replace(/\r\n/g, "\n").split("\n")) {
    if (/^```\s*[\w-]*\s*$/.test(line)) {
      if (open) out.push(open.join("\n"));
      open = open ? null : [];
    } else open?.push(line);
  }
  return out;
}

export type CodeCopyRequest = { readonly found: true; readonly code: string } | { readonly found: false; readonly count: number };

export function requestedCode(args: string, markdown: string | null): CodeCopyRequest | undefined {
  const match = /^code(?:\s+(\d+))?$/i.exec(args.trim());
  if (!match) return undefined;
  const available = codeBlocks(markdown ?? "");
  const code = match[1] ? available[Number(match[1]) - 1] : available.at(-1);
  return code === undefined ? { found: false, count: available.length } : { found: true, code };
}
