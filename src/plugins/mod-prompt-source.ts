import { readFileSync, lstatSync } from "node:fs";
import { pluginFiles } from "./paths.js";
import { modSourceTokens } from "./mod-source-tokens.js";

export function declaresPromptRead(source: string): boolean {
  const tokens = modSourceTokens(source), pattern = ["$", ".", "prompt", ".", "read", "(", ")"];
  return tokens.some((_, index) => pattern.every((text, offset) => {
    const token = tokens[index + offset];
    return token?.text === text && !token.literal;
  }) && ![".", "?"].includes(tokens[index - 1]?.text ?? ""));
}

export function inspectPromptRead(root: string): boolean {
  let bytes = 0, declared = false;
  for (const file of pluginFiles(root, ".", file => /\.(?:[cm]?js|jsx|[cm]?ts|tsx)$/.test(file))) {
    const size = lstatSync(file).size; bytes += size;
    if (size > 512000 || bytes > 4 * 1024 * 1024) throw new Error("Troppo codice per validare l’accesso alla bozza del prompt");
    declared = declaresPromptRead(readFileSync(file, "utf8")) || declared;
  }
  return declared;
}
