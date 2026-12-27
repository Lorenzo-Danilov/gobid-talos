import { EnterpriseError } from "./errors.js";
import { isRecord } from "../core/values.js";

export type OperationInput = Readonly<Record<string, unknown>>;
export interface Operation {
  readonly write: boolean;
  readonly about: string;
  readonly fields: Readonly<Record<string, string>>;
  run(input: OperationInput, env: NodeJS.ProcessEnv): unknown;
}
export type Operations = Readonly<Record<string, Operation>>;

export function requiredText(input: OperationInput, field: string): string {
  const value = input[field];
  if (typeof value !== "string" || !value.trim()) throw new EnterpriseError(`manca ${field}`);
  return value;
}

export function optionalText(input: OperationInput, field: string): string | undefined {
  return input[field] === undefined ? undefined : requiredText(input, field);
}

export function optionalFlag(input: OperationInput, field: string): boolean {
  const value = input[field];
  if (value !== undefined && typeof value !== "boolean") throw new EnterpriseError(`${field} deve essere true o false`);
  return value === true;
}

export function requiredFlag(input: OperationInput, field: string): boolean {
  if (typeof input[field] !== "boolean") throw new EnterpriseError(`${field} deve essere true o false`);
  return input[field];
}

export function optionalCount(input: OperationInput, field: string, fallback: number, most: number): number {
  const value = input[field] ?? fallback;
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0) throw new EnterpriseError(`${field} deve essere un numero intero`);
  return Math.min(value, most);
}

export function textList(input: OperationInput, field: string): readonly string[] {
  const value = input[field] ?? [];
  if (!Array.isArray(value) || value.length > 256 || value.some(item => typeof item !== "string" || !item.trim())) throw new EnterpriseError(`${field} deve essere un elenco di testi`);
  return value as string[];
}

export function fieldsOf(input: OperationInput, field: string): Readonly<Record<string, unknown>> {
  const value = input[field] ?? {};
  if (!isRecord(value)) throw new EnterpriseError(`${field} deve essere un oggetto`);
  return value;
}
