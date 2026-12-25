export interface Random {
  next(): number;
  below(limit: number): number;
  chance(probability: number): boolean;
  pick<T>(items: readonly T[]): T;
  some<T>(items: readonly T[], most: number): readonly T[];
  text(alphabet: string, least: number, most: number): string;
}

export function seededRandom(seed: number): Random {
  let state = seed >>> 0;
  const next = (): number => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
  const below = (limit: number): number => Math.floor(next() * limit);
  const pick = <T>(items: readonly T[]): T => items[below(items.length)]!;
  return { next, below, pick, chance: probability => next() < probability,
    some: (items, most) => Array.from({ length: below(most + 1) }, () => pick(items)),
    text: (alphabet, least, most) => Array.from({ length: least + below(most - least + 1) }, () => alphabet[below(alphabet.length)]).join("") };
}

export function fuzzRuns(usual: number): number {
  return Number(process.env["TALOS_FUZZ_RUNS"]) || usual;
}

export function fuzzSeed(): number {
  return Number(process.env["TALOS_FUZZ_SEED"]) || 20261225;
}

export async function fuzz(runs: number, attempt: (random: Random, index: number) => Promise<string | undefined> | string | undefined): Promise<void> {
  const seed = fuzzSeed(), found: string[] = [];
  for (let index = 0; index < fuzzRuns(runs); index++) {
    const problem = await attempt(seededRandom(seed + index * 7919), index);
    if (problem) found.push(`[TALOS_FUZZ_SEED=${seed} caso ${index}] ${problem}`);
  }
  if (found.length) throw new Error(`${found.length} casi su ${fuzzRuns(runs)}:\n${[...new Set(found)].slice(0, 25).join("\n")}`);
}
