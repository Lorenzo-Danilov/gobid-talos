import { spawn } from "node:child_process";
import type { Translator } from "../core/translator.js";
import { consolePrompt } from "../mcp/terminal-prompt.js";
import { startCallbackServer } from "../providers/oauth-callback-server.js";
import { orchestrateOAuth } from "../providers/oauth-orchestrator.js";
import { openUrl } from "../providers/open-browser.js";
import { buildAuthUrlForPort, callbackUrlForPort, startOAuthFlow, validateApiKey } from "../providers/openrouter-auth.js";
import { runManualCodeFallback } from "../providers/openrouter-manual-fallback.js";
import { readPipedText } from "./mcp-add-command.js";

const MAX_KEY_INPUT_BYTES = 16 * 1024;

export interface KeyResult { readonly ok: boolean; readonly apiKey?: string; readonly error?: string }

export interface BrowserSignIn {
  readonly env: NodeJS.ProcessEnv;
  readonly browser: boolean;
  readonly tr: Translator;
  print(line: string): void;
}

export interface AuthIo {
  readonly interactive: boolean;
  readonly browser: boolean;
  readPiped(): Promise<string | null>;
  ask(label: string, secret: boolean): Promise<string | null>;
  run(command: readonly string[], env: NodeJS.ProcessEnv): Promise<number>;
  checkOpenRouterKey(key: string): Promise<KeyResult>;
  signInOpenRouter(options: BrowserSignIn): Promise<KeyResult>;
}

export function browserLikely(env: NodeJS.ProcessEnv, platform: NodeJS.Platform = process.platform): boolean {
  if (env["SSH_CONNECTION"] || env["SSH_TTY"]) return false;
  return platform !== "linux" || Boolean(env["DISPLAY"] || env["WAYLAND_DISPLAY"] || env["WSL_DISTRO_NAME"]);
}

const ask = (label: string, secret: boolean): Promise<string | null> => consolePrompt(label, secret, new AbortController().signal);

async function signInOpenRouter({ env, browser, tr, print }: BrowserSignIn): Promise<KeyResult> {
  let reason: string | undefined;
  if (browser) {
    const result = await orchestrateOAuth(env, {
      startServer: startCallbackServer,
      buildAuthUrl: (redirectUri, challenge) => { const url = new URL(redirectUri); return buildAuthUrlForPort(Number(url.port), challenge, url.hostname); },
      openBrowser: url => openUrl(url, { print: () => {} }),
      onEvent: event => { if (event.phase === "url_built" && event.detail) print(`${tr("Se il browser non si apre, copia questo link:", "If the browser does not open, copy this link:")}\n${event.detail}`); },
    });
    if (result.ok) return result;
    reason = result.error;
  }
  return runManualCodeFallback({ print, prompt: label => ask(label, false) }, startOAuthFlow(env, callbackUrlForPort()), { translate: tr, ...(reason ? { reason } : {}) });
}

function run([executable, ...args]: readonly string[], env: NodeJS.ProcessEnv): Promise<number> {
  return new Promise(resolve => {
    const child = spawn(executable!, args, { env, stdio: "inherit", shell: process.platform === "win32" });
    child.once("error", () => resolve(-1));
    child.once("exit", code => resolve(code ?? -1));
  });
}

export function systemAuthIo(env: NodeJS.ProcessEnv): AuthIo {
  return { interactive: Boolean(process.stdin.isTTY && process.stderr.isTTY), browser: browserLikely(env), ask, run, signInOpenRouter,
    readPiped: () => readPipedText(process.stdin, MAX_KEY_INPUT_BYTES), checkOpenRouterKey: key => validateApiKey(key) };
}
