import { sha256Hex } from "../core/sha256.js";


const MAX_KEYS = 512;

interface Seen { readonly digest: string; noted: boolean }

export class ImageReadDedupe {
  private readonly seen = new Map<string, Seen>();

  shouldAttach(session: string, path: string, bytes: Buffer): boolean {
    const key = session + "\n" + path;
    const digest = sha256Hex(bytes);
    const previous = this.seen.get(key);
    this.seen.delete(key);
    if (previous && previous.digest === digest && !previous.noted) {
      this.seen.set(key, { digest, noted: true });
      return false;
    }
    this.seen.set(key, { digest, noted: false });
    while (this.seen.size > MAX_KEYS) this.seen.delete(this.seen.keys().next().value!);
    return true;
  }
}

export const imageReadDedupe = new ImageReadDedupe();

export function imageReadDedupeEnabled(env: NodeJS.ProcessEnv): boolean {
  return !/^(0|off|false|no)$/i.test((env["TALOS_IMAGE_READ_DEDUPE"] ?? "").trim());
}

export function imageAlreadySeenNote(rel: string): string {
  return `immagine ${rel} invariata e gia' allegata in questa conversazione: non la rimando. `
    + "Se non la vedi piu' (per esempio dopo una compattazione), rileggila subito e verra' riallegata.";
}
