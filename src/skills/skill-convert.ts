import { readFileSync, rmSync } from "node:fs";
import { basename } from "node:path";
import type { ExtensionHost, ExtensionInfo } from "../extensions/loader.js";
import type { ToolRegistry } from "../tools/registry.js";
import { createSkill, type CreateSkillResult } from "./skill-create.js";
import { EXTENSION_FILE, SKILL_EXTENSIONS_DIR } from "./skill-folder.js";
import { skillPackagesOf } from "./skill-packages.js";

export interface ConversionRequest { readonly id: string; readonly name?: string; readonly description?: string; readonly body?: string }
export interface ConversionPlan { readonly entry: ExtensionInfo; readonly path: string; readonly name: string; readonly description: string; readonly body: string; readonly code: string }

const RELATIVE_IMPORT = /(?:from\s*|import\s*(?:\(\s*)?|require\s*\(\s*)["']\.{1,2}\//;

export function skillNameFor(file: string): string {
  return basename(file).replace(EXTENSION_FILE, "").replace(/([a-z0-9])([A-Z])/g, "$1-$2").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 64);
}

export function planConversion(host: ExtensionHost, request: ConversionRequest, describe: (tool: string) => string): ConversionPlan {
  const id = host.resolveId(request.id), entry = host.inventory().find(item => item.id === id);
  if (!entry?.path) throw new Error(`Estensione '${request.id}' non trovata`);
  if (entry.id.startsWith("skill:")) throw new Error(`L'estensione ${entry.id} e' gia' dentro una skill`);
  if (!entry.loaded || entry.error) throw new Error(`L'estensione ${entry.id} non e' caricata: ${entry.error ?? "attivala prima di convertirla"}`);
  const code = readFileSync(entry.path, "utf8");
  if (RELATIVE_IMPORT.test(code)) throw new Error(`L'estensione ${entry.id} importa file vicini: rendila autonoma prima di convertirla`);
  const parts = [...entry.tools.map(tool => ({ name: tool, purpose: describe(tool).replace(/\s+/g, " ").trim() })), ...entry.commands.map(command => ({ name: "/" + command, purpose: host.commands.get(command)?.description ?? "" }))];
  const name = request.name?.trim() || skillNameFor(entry.path);
  return { entry, path: entry.path, code, name,
    description: (request.description?.trim() || parts.map(item => item.purpose || item.name).join(" ") || name).slice(0, 600),
    body: request.body?.trim() || ["Questa skill offre:", "", ...parts.map(item => `- \`${item.name}\`: ${item.purpose}`)].join("\n") };
}

export async function convertExtension(host: ExtensionHost, tools: ToolRegistry, plan: ConversionPlan, root: string): Promise<CreateSkillResult> {
  const packages = skillPackagesOf(tools);
  if (!packages) throw new Error("questo host non puo' attivare le estensioni delle skill");
  const file = basename(plan.path), created = createSkill(root, { name: plan.name, description: plan.description, body: plan.body,
    files: [{ path: `${SKILL_EXTENSIONS_DIR}/${file}`, content: plan.code }] });
  host.copyOptions(plan.entry.id, `skill:${plan.name}/${file}`, plan.entry.scope ?? "project");
  rmSync(plan.path);
  await host.reload();
  await packages.trust(created.skillFile);
  return created;
}
