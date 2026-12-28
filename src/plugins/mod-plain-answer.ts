import { isDeepStrictEqual } from "node:util";

const EMPTY_AS_NULL = new Set(["store.get", "settings.read"]);
const wrapped = (value: unknown): value is { readonly value: unknown } => Boolean(value) && typeof value === "object" && !Array.isArray(value)
  && Object.hasOwn(value as object, "value") && Object.keys(value as object).every(key => key === "value" || key === "version");

export async function plainAnswer<Next extends (...args: never[]) => unknown>(event: string, next: Next, handler: (next: Next) => unknown): Promise<unknown> {
  let seen: { readonly result: unknown } | undefined;
  const watched = new Proxy(next, { apply: async (target, self, args) => { const result = await Reflect.apply(target, self, args); seen = { result }; return result; } });
  const answer = await handler(watched);
  if (!wrapped(answer) || seen && (wrapped(seen.result) || isDeepStrictEqual(seen.result, answer))) return answer;
  return answer.value === undefined && EMPTY_AS_NULL.has(event) ? null : answer.value;
}
