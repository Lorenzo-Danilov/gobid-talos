import { readFileSync } from "node:fs";
import { nativeRuntime } from "../distribution/native-runtime.js";

export const TALOS_VERSION: string = (() => {
  if (nativeRuntime()) return nativeRuntime()!.version;
  try {
    const value: unknown = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8")).version;
    return typeof value === "string" ? value : "dev";
  } catch { return "dev"; }
})();
