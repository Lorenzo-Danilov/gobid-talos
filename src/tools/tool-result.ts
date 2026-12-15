import type { ToolHandlerOutput } from "../core/types.js";

export function toolOk(output: string, data: Record<string, unknown>): ToolHandlerOutput {
  return { output, structuredContent: { status: "ok", ...data } };
}

export function toolError<Code extends string = string>(output: string, code: Code, data: Record<string, unknown> = {}): ToolHandlerOutput {
  return { output, isError: true, structuredContent: { status: "error", code, ...data } };
}

export function toolFailure(output: string): ToolHandlerOutput {
  return { output, isError: true };
}
