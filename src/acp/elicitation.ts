export const ACP_ELICITATION_FIELD = "answer";

export interface AcpElicitationForm {
  readonly message: string;
  readonly requestedSchema: Readonly<Record<string, unknown>>;
}

export interface AcpElicitationResult {
  readonly action: string;
  readonly content?: Readonly<Record<string, unknown>> | null;
}

export function selectForm(title: string, items: readonly string[]): AcpElicitationForm | null {
  const labels = items.map((item) => item.trim() || "-");
  if (!labels.length) return null;
  return {
    message: title.trim() || "?",
    requestedSchema: {
      type: "object",
      properties: {
        [ACP_ELICITATION_FIELD]: {
          type: "string",
          title: title.trim() || "?",
          oneOf: labels.map((label, index) => ({ const: String(index), title: label })),
        },
      },
      required: [ACP_ELICITATION_FIELD],
    },
  };
}

export function inputForm(title: string, placeholder?: string): AcpElicitationForm {
  return {
    message: title.trim() || "?",
    requestedSchema: {
      type: "object",
      properties: {
        [ACP_ELICITATION_FIELD]: {
          type: "string",
          title: title.trim() || "?",
          ...(placeholder?.trim() ? { description: placeholder.trim() } : {}),
        },
      },
      required: [ACP_ELICITATION_FIELD],
    },
  };
}

function accepted(result: AcpElicitationResult | null | undefined): unknown {
  if (!result || result.action !== "accept" || !result.content || typeof result.content !== "object") return undefined;
  return result.content[ACP_ELICITATION_FIELD];
}

export function selectAnswer(result: AcpElicitationResult | null | undefined, count: number): number | null {
  const value = accepted(result);
  const index = typeof value === "string" && /^\d+$/.test(value) ? Number(value) : typeof value === "number" ? value : NaN;
  return Number.isInteger(index) && index >= 0 && index < count ? index : null;
}

export function inputAnswer(result: AcpElicitationResult | null | undefined): string | null {
  const value = accepted(result);
  return typeof value === "string" ? value : typeof value === "number" || typeof value === "boolean" ? String(value) : null;
}
