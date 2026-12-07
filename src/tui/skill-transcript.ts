import type { ToolCallPart } from "../core/types.js";
import type { TuiTheme } from "./branding.js";
import { fitLine, plainText } from "./terminal-text.js";
import { tr } from "./i18n.js";

export function loadedSkill(call: ToolCallPart): string | undefined {
  if (call.name === "skill_load" && typeof call.input["name"] === "string") return call.input["name"];
  if (call.name === "gobidgroup_skill" && call.input["load"] === true && Array.isArray(call.input["skills"])) {
    return call.input["skills"].filter((name): name is string => typeof name === "string").join(", ") || undefined;
  }
  if (call.name === "read_file" && typeof call.input["path"] === "string") {
    const path = call.input["path"].replaceAll("\\", "/");
    return /(?:^|\/)SKILL\.md$/i.test(path) ? path.split("/").at(-2) || "SKILL.md" : undefined;
  }
  if (call.name === "bash" && typeof call.input["command"] === "string") {
    const read = /^\s*(?:cat|type|Get-Content)(?:\s+-(?:LiteralPath|Path)|\s+-Encoding\s+(?:UTF8|UTF-8))?\s+(?:-(?:LiteralPath|Path)\s+)?(?:"([^"]+)"|'([^']+)'|([^\s;&|<>]+))\s*$/i.exec(call.input["command"]);
    const path = (read?.[1] ?? read?.[2] ?? read?.[3])?.replaceAll("\\", "/");
    if (path && /(?:^|\/)SKILL\.md$/i.test(path)) return path.split("/").at(-2) || "SKILL.md";
  }
  return undefined;
}

export function skillHeader(state: "running" | "ok" | "error", theme: TuiTheme, columns: number): string {
  const label = state === "running" ? tr("Esplorazione", "Exploring")
    : state === "error" ? tr("Errore", "Error") : tr("Esplorato", "Explored");
  return fitLine(theme.dim("  • ") + (state === "error" ? theme.red : theme.bold)(label), Math.max(1, columns - 1));
}

export function skillPreview(name: string, theme: TuiTheme, columns: number, state: "running" | "ok" | "error" = "running"): string[] {
  return [skillHeader(state, theme, columns),
    fitLine(theme.dim("    └ ") + (theme.markdownLink ?? theme.accent)(tr("Lettura", "Read"))
      + theme.dim(` SKILL.md (${plainText(name).replace(/\s+/g, " ")} skill)`), Math.max(1, columns - 1))];
}
