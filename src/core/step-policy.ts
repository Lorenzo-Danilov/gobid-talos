export interface StepDirective {
  readonly guidance?: string;
  readonly admit?: (tool: string) => boolean;
  readonly rejection?: string;
}

export interface StepPolicy {
  beforeStep(input: { readonly step: number; readonly tools: readonly string[]; readonly signal: AbortSignal }): Promise<StepDirective | null>;
  afterStep?(input: { readonly step: number; readonly tools: readonly string[]; readonly errors: number; readonly final: boolean }): void;
}
