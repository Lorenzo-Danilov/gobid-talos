import { userSettings } from "../core/user-settings.js";
import { recordOrEmpty, nonNegativeNumber } from "../core/values.js";

const SORTS = ["price", "throughput", "latency"];

const names = (value: unknown): readonly string[] | undefined => {
  const list = (Array.isArray(value) ? value : []).flatMap(item => typeof item === "string" && item.trim() ? [item.trim()] : []);
  return list.length ? list : undefined;
};
const present = (fields: Readonly<Record<string, unknown>>): Record<string, unknown> => Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined));

export function openRouterRules(env: NodeJS.ProcessEnv): Readonly<Record<string, unknown>> | undefined {
  const saved = recordOrEmpty(userSettings(env)["openrouter"]), limit = recordOrEmpty(saved["maxPrice"]);
  const maxPrice = present({ prompt: nonNegativeNumber(limit["input"]), completion: nonNegativeNumber(limit["output"]) });
  const forced = env["TALOS_OPENROUTER_PROVIDER"]?.trim();
  const rules = present({
    order: names(saved["order"]), only: names(saved["only"]), ignore: names(saved["ignore"]),
    sort: SORTS.find(sort => sort === saved["sort"]),
    max_price: Object.keys(maxPrice).length ? maxPrice : undefined,
    allow_fallbacks: saved["allowFallbacks"] === false ? false : undefined,
    require_parameters: saved["requireParameters"] === true ? true : undefined,
    data_collection: saved["dataCollection"] === undefined || saved["dataCollection"] === "allow" ? undefined : "deny",
    zdr: saved["zeroDataRetention"] === undefined || saved["zeroDataRetention"] === false ? undefined : true,
    ...(forced ? { order: [forced], allow_fallbacks: false } : {}),
  });
  return Object.keys(rules).length ? rules : undefined;
}
