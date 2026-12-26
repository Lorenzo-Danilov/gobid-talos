import { MermaidSyntaxError, type MermaidDiagram } from "./model.js";
import { parseMermaid } from "./parse.js";
import { renderDiagramSvg } from "./svg.js";
import { renderDiagramText } from "./text.js";
import { graphTree } from "./tree.js";

export { MermaidSyntaxError, parseMermaid, renderDiagramSvg, renderDiagramText };
export type { MermaidDiagram };

export function renderMermaidSvg(source: string): string {
  return renderDiagramSvg(parseMermaid(source));
}

export function renderMermaidTree(source: string, maxWidth: number): string[] | null {
  try {
    const diagram = parseMermaid(source);
    return diagram.kind === "sequence" || diagram.kind === "pie" ? null : graphTree(diagram, maxWidth);
  } catch (error) {
    if (error instanceof MermaidSyntaxError) return null;
    throw error;
  }
}

export function renderMermaidTerminal(source: string, maxWidth: number): string[] | null {
  try {
    return renderDiagramText(parseMermaid(source), maxWidth);
  } catch (error) {
    if (error instanceof MermaidSyntaxError) return null;
    throw error;
  }
}
