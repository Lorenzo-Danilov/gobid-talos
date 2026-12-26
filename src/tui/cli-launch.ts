import { CliArgumentError, type CliArgs } from "../core/cli-args.js";
import { systemPromptEnvironment } from "../core/system-prompt-flags.js";
import { cliArgumentText, cliText as tr } from "./cli-text.js";

export interface LaunchContext {
  readonly env: NodeJS.ProcessEnv;
  readonly cwd: string;
  readonly warn: (text: string) => void;
}

export function launchEnvironment(args: Pick<CliArgs, "systemPrompts">, context: LaunchContext): NodeJS.ProcessEnv | undefined {
  try {
    return systemPromptEnvironment(args.systemPrompts ?? [], context.cwd, context.env);
  } catch (error) {
    if (!(error instanceof CliArgumentError)) throw error;
    context.warn(tr("Errore: {reason}", "Error: {reason}", { reason: cliArgumentText(error) }));
    return undefined;
  }
}
