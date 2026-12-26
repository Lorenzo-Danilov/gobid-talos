import { spawn } from "node:child_process";

export type MotionSetting = "system" | "on" | "off";
export type MotionProbe = (command: string, args: readonly string[]) => Promise<string>;

export function parseMotion(value: string | undefined): MotionSetting | undefined {
  const text = value?.trim().toLowerCase();
  return text === "system" || text === "on" || text === "off" ? text : undefined;
}

let setting: MotionSetting = parseMotion(process.env["TALOS_REDUCED_MOTION"]) ?? "system";
let systemReduced = false;

export function setReducedMotion(next: { readonly setting?: MotionSetting; readonly system?: boolean }): void {
  setting = next.setting ?? setting;
  systemReduced = next.system ?? systemReduced;
}
export const reducedMotion = (): boolean => setting === "on" || setting === "system" && systemReduced;
export const motionStep = (): 0 | 1 => reducedMotion() ? 0 : 1;
export const motionClock = (): number => reducedMotion() ? 0 : Date.now();

const probe: MotionProbe = (command, args) => new Promise((resolve, reject) => {
  const child = spawn(command, [...args], { stdio: ["ignore", "pipe", "ignore"], windowsHide: true, shell: false });
  const timer = setTimeout(() => child.kill(), 3000);
  let out = "";
  child.stdout.on("data", chunk => { if (out.length < 10_000) out += String(chunk); });
  child.once("error", error => { clearTimeout(timer); reject(error); });
  child.once("close", code => { clearTimeout(timer); if (code === 0) resolve(out); else reject(new Error(String(code))); });
});

export async function detectReducedMotion(env: NodeJS.ProcessEnv, platform: NodeJS.Platform = process.platform, run: MotionProbe = probe): Promise<boolean> {
  if (env["SSH_CONNECTION"] || env["SSH_TTY"]) return false;
  const wsl = platform === "linux" && Boolean(env["WSL_DISTRO_NAME"] || env["WSL_INTEROP"]);
  try {
    if (platform === "win32" || wsl) {
      const mask = /REG_BINARY\s+([0-9a-f]{10,})/i.exec(await run("reg.exe", ["query", "HKCU\\Control Panel\\Desktop", "/v", "UserPreferencesMask"]))?.[1];
      return mask !== undefined && (parseInt(mask.slice(8, 10), 16) & 2) === 0;
    }
    if (platform === "darwin") return (await run("defaults", ["read", "com.apple.universalaccess", "reduceMotion"])).trim() === "1";
    if (platform === "linux") return (await run("gsettings", ["get", "org.gnome.desktop.interface", "enable-animations"])).trim() === "false";
  } catch { return false; }
  return false;
}

export function startReducedMotion(env: NodeJS.ProcessEnv, saved: MotionSetting | undefined, changed: () => void): void {
  setReducedMotion({ setting: saved ?? "system" });
  void detectReducedMotion(env).then(system => { if (system) { setReducedMotion({ system }); changed(); } });
}
