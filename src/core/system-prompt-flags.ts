import { readFileSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { CliArgumentError, type SystemPromptArg } from "./cli-args.js";

const MAX_BYTES = 100_000;

function promptText({ flag, value }: SystemPromptArg, cwd: string): string {
  if (!flag.endsWith("-file")) return value;
  const path = resolve(cwd, value);
  try {
    if (!statSync(path).isFile()) throw new Error("not a file");
    return readFileSync(path, "utf8");
  } catch {
    throw new CliArgumentError("non riesco a leggere il file {path}", "cannot read the file {path}", { path });
  }
}

function single(prompts: readonly SystemPromptArg[], flag: string, cwd: string): string | undefined {
  const chosen = prompts.filter(prompt => prompt.flag === flag || prompt.flag === `${flag}-file`);
  if (chosen.length > 1) throw new CliArgumentError("usa {flag} o {flag}-file una sola volta", "use {flag} or {flag}-file only once", { flag });
  if (!chosen[0]) return undefined;
  const text = promptText(chosen[0], cwd).trim();
  if (!text) throw new CliArgumentError("le istruzioni di {flag} sono vuote", "the instructions of {flag} are empty", { flag: chosen[0].flag });
  if (Buffer.byteLength(text) > MAX_BYTES || text.includes("\0")) {
    throw new CliArgumentError("le istruzioni di {flag} superano 100 KB o non sono testo", "the instructions of {flag} are over 100 KB or not text", { flag: chosen[0].flag });
  }
  return text;
}

export function systemPromptEnvironment(prompts: readonly SystemPromptArg[], cwd: string, env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const replaced = single(prompts, "--system-prompt", cwd), added = single(prompts, "--append-system-prompt", cwd);
  return {
    ...(replaced ? { TALOS_SYSTEM_PROMPT: replaced } : {}),
    ...(added ? { TALOS_SYSTEM_APPEND: [env["TALOS_SYSTEM_APPEND"], added].filter(Boolean).join("\n\n") } : {}),
  };
}
