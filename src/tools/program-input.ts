import type { ToolHandlerOutput } from "../core/types.js";

const AsyncFunction = (async () => {}).constructor as new (...args: string[]) => unknown;

export function programSyntaxError(code: string): ToolHandlerOutput | undefined {
  try {
    new AsyncFunction("tools", "state", "console", "require", "process", code);
    return undefined;
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    const detail = "JavaScript non valido: " + error.message;
    const recovery = "Nessuna operazione avviata; stato del kernel conservato. "
      + "Per un solo comando usa execute mode=call, tool=bash, args.command. "
      + "Nei programmi passa script e testi nel parametro JSON data e leggili con tools.$data: "
      + "non inserire ritorni a capo letterali o virgolette non protette in stringhe JavaScript.";
    return { output: `${detail}\n${recovery}`, isError: true,
      structuredContent: { status: "syntax_error", stage: "parse", operationsStarted: false, detail, recovery } };
  }
}
