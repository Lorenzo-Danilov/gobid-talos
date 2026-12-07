import { untrustedPromptText } from "../core/host-markers.js";

export function neutralizeHostMarkers(text: string): string {
  return untrustedPromptText(text);
}
