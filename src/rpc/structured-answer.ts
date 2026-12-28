import { errorText } from "../core/values.js";
import { checkOutputSchema, extractStructuredOutput, outputSchemaError, type OutputSchema } from "../core/structured-output.js";
import type { AgentEvent } from "../core/types.js";

export type RpcStructuredEvent =
  | { readonly type: "structured_output"; readonly value: unknown }
  | { readonly type: "structured_retry"; readonly reason: string; readonly attempt: number };

export type StructuredCheck =
  | { readonly kind: "ready"; readonly value: unknown }
  | { readonly kind: "retry"; readonly reason: string; readonly attempt: number; readonly message: string }
  | { readonly kind: "failed"; readonly reason: string };

export const STRUCTURED_CORRECTIONS = 2;

export class StructuredAnswer {
  private text = "";
  private corrections = 0;

  private constructor(private readonly schema: OutputSchema) {}

  static from(schema: unknown): StructuredAnswer | undefined {
    if (schema === undefined) return undefined;
    checkOutputSchema(schema);
    return new StructuredAnswer(schema);
  }

  request(input: string): string {
    return `${input}\n\n[FORMATO_RISPOSTA]\nConcludi con un solo valore JSON valido per questo JSON Schema, senza altro testo ne' blocchi di codice:\n${JSON.stringify(this.schema)}\n[/FORMATO_RISPOSTA]`;
  }

  observe(event: AgentEvent): void {
    if (event.type === "text") this.text += event.delta;
    else if (event.type === "tool_result") this.text = "";
  }

  check(): StructuredCheck {
    const text = this.text.trim();
    this.text = "";
    let reason: string;
    try {
      const value = extractStructuredOutput(text), problem = outputSchemaError(this.schema, value);
      if (!problem) return { kind: "ready", value };
      reason = problem;
    } catch (error) {
      reason = text ? `JSON non valido: ${errorText(error)}` : "risposta vuota";
    }
    if (this.corrections >= STRUCTURED_CORRECTIONS) return { kind: "failed", reason };
    this.corrections += 1;
    return { kind: "retry", reason, attempt: this.corrections, message: this.request(`La risposta precedente non rispetta lo schema (${reason}). Rispondi di nuovo senza ripetere il lavoro gia' fatto.`) };
  }
}
