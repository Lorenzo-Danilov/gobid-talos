import type { TuiTheme } from "./branding.js";
import { renderMarkdown } from "./markdown.js";
import { memoryLinkHref, savedMemoryHref, type MemoryCardSource } from "./memory-card.js";
import { projectMemoryLibrary } from "./memory-modal.js";
import { DEFAULT_MEMORY_PALETTE } from "./memory-palette.js";

export function themedMemorySource(dir: string | undefined, theme: () => TuiTheme): MemoryCardSource {
  const library = projectMemoryLibrary(dir);
  return { render: (body, width) => renderMarkdown(body, { width, theme: theme() }), palette: () => theme().memory ?? DEFAULT_MEMORY_PALETTE, ...(library ? { library } : {}) };
}

export const memoryDetailsOf = (source: MemoryCardSource) => (callId: string, memory: Readonly<Record<string, unknown>>) =>
  ({ href: savedMemoryHref(callId, memory, source), linkHref: (name: string) => memoryLinkHref(name, source), render: source.render });
