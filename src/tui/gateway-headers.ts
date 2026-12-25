import type { GatewayPreset } from "../providers/gateway-presets.js";
import type { InputControl } from "./repl.js";
import { tr } from "./i18n.js";

export async function promptGatewayHeaders(ctl: Pick<InputControl, "promptInput">, preset: GatewayPreset | undefined, panelTitle: string): Promise<Readonly<Record<string, string>> | null> {
  const entries: (readonly [string, string])[] = [];
  for (const header of preset?.headers ?? []) {
    const value = await ctl.promptInput(tr("Header {name} (facoltativo, vuoto per saltarlo)", "Header {name} (optional, empty to skip)", { name: header.name }),
      { panelTitle, secret: header.secret, maxLength: 8000, placeholder: header.example });
    if (value === null) return null;
    if (value.trim()) entries.push([header.name, value.trim()]);
  }
  return Object.fromEntries(entries);
}
