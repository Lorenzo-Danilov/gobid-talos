import { tr } from "../tui/i18n.js";

export interface ThinArgs {
  readonly continueLast?: boolean;
  readonly sessionId?: string;
  readonly model?: string;
  readonly yolo?: boolean;
}

export type ThinArgsResult = { readonly ok: true; readonly args: ThinArgs } | { readonly ok: false; readonly error: string };

export function parseThinArgs(argv: readonly string[]): ThinArgsResult {
  let args: ThinArgs = {};
  for (let index = 0; index < argv.length; index++) {
    const token = argv[index]!;
    const value = (): string | undefined => {
      const next = argv[index + 1];
      if (!next || next.startsWith("-")) return undefined;
      index++;
      return next;
    };
    switch (token) {
      case "--thin":
        break;
      case "-c":
      case "--continue":
        args = { ...args, continueLast: true };
        break;
      case "--yolo":
        args = { ...args, yolo: true };
        break;
      case "--resume":
      case "-m":
      case "--model": {
        const given = value();
        if (!given) return { ok: false, error: tr("{flag} richiede un valore", "{flag} requires a value", { flag: token }) };
        args = token === "--resume" ? { ...args, sessionId: given } : { ...args, model: given };
        break;
      }
      default:
        return { ok: false, error: tr("Opzione non supportata con --thin: {flag}", "Option not supported with --thin: {flag}", { flag: token }) };
    }
  }
  return { ok: true, args };
}
