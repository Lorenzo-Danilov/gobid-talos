import { consolePrompt } from "../mcp/terminal-prompt.js";
import { openUrl } from "../providers/open-browser.js";
import { browserLikely } from "./auth-io.js";

export interface CliQuestions {
  readonly interactive: boolean;
  readonly browser: boolean;
  ask(label: string, secret: boolean, signal?: AbortSignal): Promise<string | null>;
  open(url: string): Promise<unknown>;
}

export function terminalQuestions(env: NodeJS.ProcessEnv): CliQuestions {
  return { interactive: Boolean(process.stdin.isTTY && process.stderr.isTTY), browser: browserLikely(env),
    ask: (label, secret, signal = new AbortController().signal) => consolePrompt(label, secret, signal), open: url => openUrl(url, { print: () => {} }) };
}

export async function agrees(questions: CliQuestions, label: string): Promise<boolean> {
  return questions.interactive && /^(?:s|si|sì|sí|y|yes|j|ja)$/i.test((await questions.ask(label, false))?.trim() ?? "");
}
