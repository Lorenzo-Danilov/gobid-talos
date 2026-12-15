import { existsSync, readFileSync } from "node:fs";
import { isRecord } from "./values.js";

export function readJsonObject(path: string): Record<string, unknown> | null {
  try {
    if (!existsSync(path)) return null;
    const data = JSON.parse(readFileSync(path, "utf8")) as unknown;
    return isRecord(data) ? data : null;
  } catch {
    return null;
  }
}
