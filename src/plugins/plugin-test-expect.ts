import { errorText } from "../core/values.js";
import { inspect } from "node:util";

type Check = (received: unknown) => boolean;
const ASYMMETRIC = Symbol("talos.test.asymmetric");
interface Asymmetric { readonly [ASYMMETRIC]: Check; readonly text: string }

const asymmetric = (text: string, check: Check): Asymmetric => ({ [ASYMMETRIC]: check, text });
const isAsymmetric = (value: unknown): value is Asymmetric => Boolean(value && typeof value === "object" && ASYMMETRIC in value);
const show = (value: unknown) => isAsymmetric(value) ? value.text : inspect(value, { depth: 6, breakLength: 120 });

export function deepEqual(a: unknown, b: unknown, strict: boolean): boolean {
  if (isAsymmetric(b)) return b[ASYMMETRIC](a);
  if (isAsymmetric(a)) return a[ASYMMETRIC](b);
  if (Object.is(a, b)) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (strict && Object.getPrototypeOf(a) !== Object.getPrototypeOf(b)) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (a instanceof Date && b instanceof Date) return a.getTime() === b.getTime();
  if (a instanceof RegExp && b instanceof RegExp) return String(a) === String(b);
  if (a instanceof Map && b instanceof Map) return a.size === b.size && [...a].every(([key, value]) => b.has(key) && deepEqual(value, b.get(key), strict));
  if (a instanceof Set && b instanceof Set) return a.size === b.size && [...a].every(value => [...b].some(other => deepEqual(value, other, strict)));
  if (Array.isArray(a) && Array.isArray(b) && a.length !== b.length) return false;
  const keys = (value: object) => Object.keys(value).filter(key => strict || (value as Record<string, unknown>)[key] !== undefined);
  const left = keys(a), right = keys(b);
  if (left.length !== right.length) return false;
  return left.every(key => Object.hasOwn(b, key) && deepEqual((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key], strict));
}

function matchesObject(received: unknown, shape: unknown): boolean {
  if (isAsymmetric(shape)) return shape[ASYMMETRIC](received);
  if (Array.isArray(shape)) return Array.isArray(received) && received.length === shape.length && shape.every((item, index) => matchesObject(received[index], item));
  if (!shape || typeof shape !== "object") return deepEqual(received, shape, false);
  if (!received || typeof received !== "object") return false;
  return Object.entries(shape).every(([key, value]) => key in received && matchesObject((received as Record<string, unknown>)[key], value));
}

function property(received: unknown, path: string | readonly string[]): { found: boolean; value: unknown } {
  const parts = typeof path === "string" ? path.split(".") : path;
  let current: unknown = received;
  for (const part of parts) {
    if (current === null || current === undefined || !(part in Object(current))) return { found: false, value: undefined };
    current = (current as Record<string, unknown>)[part];
  }
  return { found: true, value: current };
}

type Constructor = abstract new (...args: never[]) => unknown;
type ThrowExpectation = string | RegExp | Constructor | { message: string } | undefined;

function thrownMatches(error: unknown, expected: ThrowExpectation): boolean {
  const message = errorText(error);
  if (expected === undefined) return true;
  if (typeof expected === "string") return message.includes(expected);
  if (expected instanceof RegExp) return expected.test(message);
  if (typeof expected === "function") return error instanceof expected;
  return message === expected.message;
}

type Matcher = (received: unknown, ...args: never[]) => [boolean, string];
const MATCHERS: Record<string, Matcher> = {
  toBe: (received, expected: unknown) => [Object.is(received, expected), "to be " + show(expected)],
  toEqual: (received, expected: unknown) => [deepEqual(received, expected, false), "to equal " + show(expected)],
  toStrictEqual: (received, expected: unknown) => [deepEqual(received, expected, true), "to strictly equal " + show(expected)],
  toMatchObject: (received, expected: object) => [matchesObject(received, expected), "to match object " + show(expected)],
  toContain: (received, item: unknown) => [typeof received === "string" ? received.includes(String(item)) : Array.isArray(received) && received.includes(item), "to contain " + show(item)],
  toContainEqual: (received, item: unknown) => [Array.isArray(received) && received.some(value => deepEqual(value, item, false)), "to contain equal " + show(item)],
  toHaveLength: (received, length: number) => [(received as { length?: unknown } | null)?.length === length, "to have length " + length],
  toHaveProperty: (received, path: string | readonly string[], ...value: unknown[]) => {
    const found = property(received, path);
    return [found.found && (value.length === 0 || deepEqual(found.value, value[0], false)), "to have property " + String(path) + (value.length ? " = " + show(value[0]) : "")];
  },
  toBeUndefined: received => [received === undefined, "to be undefined"],
  toBeDefined: received => [received !== undefined, "to be defined"],
  toBeNull: received => [received === null, "to be null"],
  toBeTruthy: received => [Boolean(received), "to be truthy"],
  toBeFalsy: received => [!received, "to be falsy"],
  toBeNaN: received => [Number.isNaN(received), "to be NaN"],
  toBeGreaterThan: (received, bound: number | bigint) => [(received as number) > bound, "to be greater than " + bound],
  toBeGreaterThanOrEqual: (received, bound: number | bigint) => [(received as number) >= bound, "to be >= " + bound],
  toBeLessThan: (received, bound: number | bigint) => [(received as number) < bound, "to be less than " + bound],
  toBeLessThanOrEqual: (received, bound: number | bigint) => [(received as number) <= bound, "to be <= " + bound],
  toMatch: (received, pattern: string | RegExp) => [typeof received === "string" && (typeof pattern === "string" ? received.includes(pattern) : pattern.test(received)), "to match " + String(pattern)],
  toStartWith: (received, prefix: string) => [typeof received === "string" && received.startsWith(prefix), "to start with " + show(prefix)],
  toEndWith: (received, suffix: string) => [typeof received === "string" && received.endsWith(suffix), "to end with " + show(suffix)],
  toBeInstanceOf: (received, expected: Constructor) => [received instanceof expected, "to be an instance of " + expected.name],
  toThrow: (received, expected?: ThrowExpectation) => {
    if (typeof received !== "function") return [false, "to be a function that throws"];
    try { (received as () => unknown)(); } catch (error) { return [thrownMatches(error, expected), "to throw " + show(expected ?? "an error")]; }
    return [false, "to throw"];
  },
};

export class ExpectationError extends Error { override readonly name = "ExpectationError"; }

function matcherSet(received: () => Promise<unknown> | unknown, negate: boolean, label: string, mode: "sync" | "resolves" | "rejects"): Record<string, (...args: unknown[]) => unknown> {
  return Object.fromEntries(Object.entries(MATCHERS).map(([name, matcher]) => [name, (...args: unknown[]) => {
    const judge = (value: unknown) => {
      const target = name === "toThrow" && mode === "rejects" ? () => { throw value; } : value;
      const [pass, description] = (matcher as (received: unknown, ...rest: unknown[]) => [boolean, string])(target, ...args);
      if (pass === negate) throw new ExpectationError((label ? label + ": " : "") + "expected " + show(value) + (negate ? " not " : " ") + description);
    };
    if (mode === "sync") return judge(received());
    return Promise.resolve().then(received).then(
      value => { if (mode === "rejects") throw new ExpectationError((label ? label + ": " : "") + "expected a rejection, got " + show(value)); judge(value); },
      error => { if (mode === "resolves") throw new ExpectationError((label ? label + ": " : "") + "expected a resolution, got " + show(error)); judge(error); });
  }]));
}

function expectation(received: unknown, label: string) {
  const lazy = () => received;
  const promised = () => typeof received === "function" ? (received as () => unknown)() : received;
  return { ...matcherSet(lazy, false, label, "sync"), not: matcherSet(lazy, true, label, "sync"),
    resolves: { ...matcherSet(promised, false, label, "resolves"), not: matcherSet(promised, true, label, "resolves") },
    rejects: { ...matcherSet(promised, false, label, "rejects"), not: matcherSet(promised, true, label, "rejects") } };
}

export const expect = Object.assign((received: unknown, message?: string) => expectation(received, message ?? ""), {
  any: (expected: Constructor) => asymmetric("any(" + expected.name + ")", value => value instanceof expected
    || (expected as unknown) === String && typeof value === "string" || (expected as unknown) === Number && typeof value === "number" || (expected as unknown) === Boolean && typeof value === "boolean"),
  anything: () => asymmetric("anything()", value => value !== null && value !== undefined),
  stringContaining: (text: string) => asymmetric("stringContaining(" + JSON.stringify(text) + ")", value => typeof value === "string" && value.includes(text)),
  stringMatching: (pattern: string | RegExp) => asymmetric("stringMatching(" + String(pattern) + ")", value => typeof value === "string" && (typeof pattern === "string" ? value.includes(pattern) : pattern.test(value))),
  objectContaining: (shape: object) => asymmetric("objectContaining(" + show(shape) + ")", value => matchesObject(value, shape)),
  arrayContaining: (items: readonly unknown[]) => asymmetric("arrayContaining(" + show(items) + ")", value => Array.isArray(value) && items.every(item => value.some(other => deepEqual(other, item, false)))),
});
