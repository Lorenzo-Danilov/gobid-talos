import { redactSecrets } from "../core/secrets.js";
import { commandPurposes } from "./command-purpose.js";
import { oneLine, plainText } from "./terminal-text.js";

export const COMMAND_LABEL = "Bash";
const SHORT_COMMAND = 40;
const SIMPLE = /^[\w@./:+=,-]+(?: [\w@./:+=,-]+)*$/;
const LOOKING = /^(?:rg|grep|egrep|fgrep|ag|sed|awk|jq|cat|head|tail|nl|wc|find|fd|stat|ps|ss|lsof|kill|pkill)$/;
const SHOWN = 2;

function spoken(purposes: readonly string[]): string {
  const [first = "", ...rest] = purposes.slice(0, SHOWN);
  const lowered = rest.map(text => /^\p{Lu}\p{Ll}/u.test(text) ? text.charAt(0).toLowerCase() + text.slice(1) : text);
  return [first, ...lowered].join(" · ") + (purposes.length > SHOWN ? ` +${purposes.length - SHOWN}` : "");
}

export function commandPhrase(command: string, description?: unknown): string | null {
  const described = typeof description === "string" ? oneLine(redactSecrets(plainText(description))).trim() : "";
  if (described) return described;
  const source = plainText(command).trim();
  if (source.length <= SHORT_COMMAND && SIMPLE.test(source) && !LOOKING.test(source.split(" ")[0]!)) return null;
  const purposes = commandPurposes(source);
  return purposes.length ? spoken(purposes) : null;
}

export function commandLabel(command: string, description?: unknown): string {
  return commandPhrase(command, description) ?? `${COMMAND_LABEL}  ${oneLine(plainText(command)).trim()}`;
}
