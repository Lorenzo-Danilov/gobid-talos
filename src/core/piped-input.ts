import { fstatSync } from "node:fs";
import type { Readable } from "node:stream";

const MAX_BYTES = 10 * 1024 * 1024, FIRST_DATA_MS = 3000;
export interface PipedInput { readonly text: string; readonly problem?: "slow" | "large" }

export function inputIsPiped(descriptor = 0): boolean {
  try { const stat = fstatSync(descriptor); return stat.isFIFO() || stat.isFile() || stat.isSocket(); } catch { return false; }
}

export function readPipedInput(input: Readable, waitMs = FIRST_DATA_MS): Promise<PipedInput> {
  return new Promise(resolve => {
    const chunks: Buffer[] = [];
    let size = 0;
    const finish = (problem?: PipedInput["problem"]): void => {
      clearTimeout(timer);
      input.off("data", take).off("end", end).off("error", end);
      input.pause();
      if (problem) input.destroy();
      resolve({ text: problem ? "" : Buffer.concat(chunks).toString("utf8").trim(), ...(problem ? { problem } : {}) });
    };
    const end = (): void => finish();
    const take = (chunk: Buffer | string): void => {
      clearTimeout(timer);
      const bytes = Buffer.from(chunk);
      size += bytes.length;
      if (size > MAX_BYTES) finish("large"); else chunks.push(bytes);
    };
    const timer = setTimeout(() => finish("slow"), waitMs);
    input.on("data", take).once("end", end).once("error", end);
  });
}

export const withPipedInput = (prompt: string, piped: string): string => [prompt, piped && `<stdin>\n${piped}\n</stdin>`].filter(Boolean).join("\n\n");
