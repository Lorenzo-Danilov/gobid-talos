import { themeRecolor, type Recolor } from "./theme-recolor.js";
import type { ThemeSpec } from "./theme.js";

export class ConversationColors {
  private spec: ThemeSpec | undefined;
  private originals = new Map<number, { readonly text: string; readonly spec: ThemeSpec }>();

  change(next: ThemeSpec | undefined): Recolor | undefined {
    const previous = this.spec;
    this.spec = next;
    return previous && next && previous !== next ? themeRecolor(previous, next) : undefined;
  }

  repaint(lines: string[], ids: readonly number[], previous: ThemeSpec, recolor: Recolor): void {
    const kept: typeof this.originals = new Map();
    lines.forEach((line, index) => {
      const id = ids[index]!, original = this.originals.get(id), next = recolor(line);
      if (original) kept.set(id, original);
      else if (next !== line) kept.set(id, { text: line, spec: previous });
      lines[index] = next;
    });
    this.originals = kept;
  }

  get current(): ThemeSpec | undefined { return this.spec; }

  original(id: number | undefined): string | undefined { return id === undefined ? undefined : this.originals.get(id)?.text; }

  rewrite(id: number | undefined, text: string): string {
    const original = id === undefined ? undefined : this.originals.get(id);
    if (!original || !this.spec) return text;
    this.originals.set(id!, { text, spec: original.spec });
    return themeRecolor(original.spec, this.spec)(text, true);
  }

  clear(): void { this.originals.clear(); }
}
