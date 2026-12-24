import { tr } from "./i18n.js";
import { collapsibleRegistry, type CollapsibleRegistry } from "../core/collapsible-output.js";

export interface CollapsibleSink {
  write(text: string): void;
  logLength(): number;
  fold(start: number, end: number, summary: string): number;
}

export interface WriteCollapsibleOptions {
  readonly summary: string;
  readonly body: string;
  readonly collapseThreshold?: number;
  readonly registry?: CollapsibleRegistry;
  readonly command?: string;
}

const DEFAULT_THRESHOLD = 8;

export function writeCollapsibleOutput(sink: CollapsibleSink, opts: WriteCollapsibleOptions): string | null {
  const { summary, body } = opts;
  const threshold = opts.collapseThreshold ?? DEFAULT_THRESHOLD;
  const registry = opts.registry ?? collapsibleRegistry;
  const bodyLines = body.replace(/\n+$/, "").split("\n");

  if (bodyLines.length <= threshold) {
    sink.write(body.endsWith("\n") ? body : body + "\n");
    return null;
  }

  const coId = registry.register({
    summary,
    content: () => body,
    open: false,
  });

  sink.write(summary.endsWith("\n") ? summary : summary + "\n");
  const start = sink.logLength();
  sink.write(body.endsWith("\n") ? body : body + "\n");
  const end = sink.logLength();
  sink.fold(start, end, foldSummaryLine(bodyLines.length, opts.command));

  return coId;
}

export function foldSummaryLine(lines: number, command?: string): string {
  const what = command ? `/${command}` : "output";
  return `  ${tr("… {p0}: altre {p1} righe · /expand per aprire", "… {p0}: {p1} more lines · /expand to open", { p0: what, p1: lines })}`;
}
