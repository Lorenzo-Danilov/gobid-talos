import { redactSecrets } from "../core/secrets.js";
import type { LinkButton } from "./link-button.js";

const SHOWN = new Set(["http:", "https:", "mailto:", "file:"]);
const HAND = "\x1b]22;pointer\x1b\\";
const ARROW = "\x1b]22;\x1b\\";

export function linkUnder(links: readonly LinkButton[], pointer: { readonly x: number; readonly y: number } | undefined): LinkButton | undefined {
  return pointer && links.find(link => link.row === pointer.y && pointer.x >= link.start && pointer.x <= link.end);
}

export function hoverAddress(href: string | undefined): string | undefined {
  if (!href) return undefined;
  let url: URL;
  try { url = new URL(href); } catch { return undefined; }
  if (!SHOWN.has(url.protocol)) return undefined;
  url.username = ""; url.password = "";
  return redactSecrets(url.href).replace(/[^\x20-\x7e]/g, "");
}

export class PointerShape {
  private hand = false;
  constructor(private readonly write: (text: string) => void, private readonly supported: boolean) {}
  set(hand: boolean): void {
    if (!this.supported || hand === this.hand) return;
    this.hand = hand;
    this.write(hand ? HAND : ARROW);
  }
}
