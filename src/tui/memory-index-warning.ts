import type { Harness } from "../core/bootstrap.js";
import { indexOverflow, readMemoryIndex } from "../core/project-memory.js";
import type { TuiTheme } from "./branding.js";
import { tr } from "./i18n.js";

export function memoryIndexNotice(memoryDir: string | undefined): string {
  const overflow = memoryDir ? indexOverflow(readMemoryIndex(memoryDir)) : undefined;
  return overflow
    ? tr("L'indice della memoria (MEMORY.md) è troppo lungo: {hidden} righe su {total} non vengono lette. Accorcialo o unisci le memorie simili con /memory.",
      "The memory index (MEMORY.md) is too long: {hidden} of {total} lines are not read. Shorten it or merge similar memories with /memory.", overflow)
    : "";
}

export function writeMemoryIndexWarning(harness: { readonly config: Pick<Harness["config"], "memoryDir"> }, output: { write(text: string): void }, theme: Pick<TuiTheme, "yellow">): void {
  const notice = memoryIndexNotice(harness.config.memoryDir);
  if (notice) output.write(theme.yellow("\n  " + notice + "\n"));
}
