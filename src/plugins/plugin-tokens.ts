import { readFileSync } from "node:fs";
import { parseFrontmatterDocument } from "../core/frontmatter.js";
import { estimateTokens } from "../core/token-estimate.js";
import type { PluginDescriptor } from "./manifest.js";

export interface PluginWeight { readonly always: number; readonly onUse: number }

export function pluginWeight(plugin: PluginDescriptor): PluginWeight {
  let always = 0, onUse = 0;
  for (const file of [...plugin.skills, ...plugin.agents]) {
    try {
      const { fields, body } = parseFrontmatterDocument(readFileSync(file, "utf8"));
      if (fields["disable-model-invocation"] !== true) always += estimateTokens(`${plugin.name}:${String(fields["name"] ?? "")} ${String(fields["description"] ?? "")}`);
      onUse += estimateTokens(body);
    } catch { }
  }
  for (const command of plugin.commands) { always += estimateTokens(`${plugin.name}:${command.name} ${command.description}`); onUse += estimateTokens(command.body); }
  return { always, onUse };
}
