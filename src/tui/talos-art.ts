import { TALOS_ART_ROWS } from "./talos-art-rows.js";

const empty: readonly string[] = Object.freeze([]);

export function talosArtwork(columns: number): readonly string[] {
  return columns >= 30 ? TALOS_ART_ROWS : empty;
}
