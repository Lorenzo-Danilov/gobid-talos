import { readFileSync, lstatSync } from "node:fs";
import { pluginFiles } from "./paths.js";

import { modSourceTokens, type SourceToken } from "./mod-source-tokens.js";
import { expandEnvironmentAliases } from "./mod-environment-aliases.js";
export interface EnvironmentDeclarations { readonly get: readonly string[]; readonly set: readonly string[] }

export function inspectEnvironmentDeclarations(root: string): EnvironmentDeclarations {
  const get = new Set<string>(), set = new Set<string>(); let bytes = 0;
  for (const file of pluginFiles(root, ".", file => /\.(?:[cm]?js|jsx|[cm]?ts|tsx)$/.test(file))) {
    const size = lstatSync(file).size; bytes += size;
    if (size > 512000 || bytes > 4 * 1024 * 1024) throw new Error("Troppo codice per validare le dichiarazioni ambiente della mod");
    const names = environmentDeclarations(readFileSync(file, "utf8"));
    for (const name of names.get) get.add(name); for (const name of names.set) set.add(name);
  }
  return { get: [...get].sort(), set: [...set].sort() };
}

function member(tokens: readonly SourceToken[], index: number): { name?: string; next: number } | undefined {
  if (tokens[index]?.text === "?") {
    if (tokens[index + 1]?.text !== ".") return;
    index += 2;
    if (tokens[index]?.text !== "[") {
      const token = tokens[index];
      return token && !token.literal ? { name: token.text, next: index + 1 } : undefined;
    }
  } else if (tokens[index]?.text === ".") {
    const token = tokens[index + 1];
    return token && !token.literal ? { name: token.text, next: index + 2 } : undefined;
  }
  if (tokens[index]?.text !== "[") return;
  const token = tokens[index + 1];
  return token?.literal && !token.escaped && tokens[index + 2]?.text === "]"
    ? { name: token.text, next: index + 3 } : { next: index + 1 };
}

export function environmentDeclarations(source: string): EnvironmentDeclarations {
  const tokens = expandEnvironmentAliases(modSourceTokens(source));
  const get = new Set<string>(), set = new Set<string>();
  for (let index = 0; index < tokens.length; index++) {
    if (tokens[index]?.literal) continue;
    const env = member(tokens, index);
    if (env?.name !== "env") continue;
    const method = member(tokens, env.next);
    if (method && method.name === undefined) throw new Error("env.get/set richiede un metodo statico get o set");
    if (method?.name !== "get" && method?.name !== "set") continue;
    let call = method.next;
    if (tokens[call]?.text === "?" && tokens[call + 1]?.text === ".") call += 2;
    if (tokens[call]?.text !== "(") throw new Error("env.get/set richiede una chiamata diretta con nome letterale");
    const name = tokens[call + 1], end = tokens[call + 2]?.text;
    const getEnd = end === ")" || end === "," && tokens[call + 3]?.text === ")";
    if (!name?.literal || name.escaped || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(name.text) || !(method.name === "get" ? getEnd : end === ","))
      throw new Error("env.get/set richiede un nome letterale senza escape, non calcolato");
    (method.name === "get" ? get : set).add(name.text);
  }
  return { get: [...get].sort(), set: [...set].sort() };
}
