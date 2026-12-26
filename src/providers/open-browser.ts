import { errorText } from "../core/values.js";
import { spawn } from "node:child_process";


export type Platform = NodeJS.Platform;

export function browserCommand(
  platform: Platform,
  url: string,
): { readonly cmd: string; readonly args: readonly string[] } {
  switch (platform) {
    case "darwin":
      return { cmd: "open", args: [url] };
    case "win32":
      return { cmd: "explorer.exe", args: [url] };
    default:
      return { cmd: "xdg-open", args: [url] };
  }
}

function isOpenableUrl(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === "http:" || u.protocol === "https:";
  } catch {
    return false;
  }
}

export interface OpenUrlResult {
  readonly opened: boolean;
  readonly printed: boolean;
  readonly command?: string;
  readonly error?: string;
}

export interface OpenUrlOptions {
  readonly platform?: Platform;
  readonly spawnImpl?: typeof spawn;
  readonly print?: (text: string) => void;
  readonly forcePrint?: boolean;
  readonly settleMs?: number;
}

function printLink(url: string, print: (text: string) => void): void {
  print(`Apri questo URL nel browser per continuare:\n\n  ${url}\n`);
}

export async function openUrl(url: string, opts: OpenUrlOptions = {}): Promise<OpenUrlResult> {
  const platform = opts.platform ?? process.platform;
  const spawnImpl = opts.spawnImpl ?? spawn;
  const print = opts.print ?? ((t: string) => console.log(t));
  const settleMs = opts.settleMs ?? 1500;

  if (!isOpenableUrl(url)) {
    printLink(url, print);
    return { opened: false, printed: true, error: "URL non valido (atteso http/https)" };
  }

  if (opts.forcePrint) {
    printLink(url, print);
    return { opened: false, printed: true };
  }

  const { cmd, args } = browserCommand(platform, url);

  return new Promise<OpenUrlResult>((resolve) => {
    let settled = false;
    const finish = (result: OpenUrlResult): void => {
      if (settled) return;
      settled = true;
      resolve(result);
    };

    let child: ReturnType<typeof spawn>;
    try {
      child = spawnImpl(cmd, args, { stdio: "ignore", detached: true, windowsHide: true });
    } catch (err) {
      printLink(url, print);
      finish({ opened: false, printed: true, command: cmd, error: errMsg(err) });
      return;
    }

    child.on("error", (err: Error) => {
      printLink(url, print);
      finish({ opened: false, printed: true, command: cmd, error: errMsg(err) });
    });

    try {
      child.unref();
    } catch {
    }

    setTimeout(() => finish({ opened: true, printed: false, command: cmd }), settleMs);
  });
}

function errMsg(err: unknown): string {
  return errorText(err);
}
