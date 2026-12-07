import { cloneRuntimeEnvironment } from "../core/runtime-environment.js";

interface NativeRuntime {
  readonly version: string;
  readonly resources: Readonly<Record<string, string>>;
  readonly computerUse: unknown;
}
const key = Symbol.for("talos.native.runtime");
export function nativeRuntime(): NativeRuntime | undefined {
  return (globalThis as unknown as Record<symbol, NativeRuntime | undefined>)[key];
}
export function installNativeRuntime(runtime: NativeRuntime): void {
  Object.defineProperty(globalThis, key, { value: Object.freeze({ ...runtime, resources: Object.freeze({ ...runtime.resources }) }), writable: false, configurable: false });
}
export function helperRuntimeEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return nativeRuntime() ? cloneRuntimeEnvironment(env, { BUN_BE_BUN: "1" }) : env;
}
