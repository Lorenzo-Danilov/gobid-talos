import type { ModelTurn, ToolCallPart } from "./types.js";

export function classifyBrokenToolArgs(
  calls: readonly ToolCallPart[],
  stopReason: ModelTurn["stopReason"],
): readonly ToolCallPart[] {
  if (stopReason === "max_tokens" || !calls.some(call => call.inputTruncatedChars && !call.inputMalformed)) return calls;
  return calls.map(call => call.inputTruncatedChars && !call.inputMalformed ? { ...call, inputMalformed: true } : call);
}

export function brokenToolArgsMessage(call: ToolCallPart): string {
  const chars = call.inputTruncatedChars ?? 0;
  if (call.inputMalformed) {
    return "JSON degli argomenti non valido (" + chars + " caratteri, risposta non arrivata al limite di output). "
      + "La chiamata non e' stata eseguita. Rifalla piu' semplice: chiama lo strumento direttamente invece di annidarne "
      + "gli argomenti in un altro JSON, e passa testi lunghi o con molti caratteri speciali in un campo a parte "
      + "(data per execute, content per write_file).";
  }
  return "argomenti troncati: " + chars + " caratteri di JSON incompleto, la risposta ha raggiunto il limite di output. "
    + "La chiamata non e' stata eseguita. Rifalla con un payload piu' piccolo (write_file con append=true oppure edit_file).";
}
