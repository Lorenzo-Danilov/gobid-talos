const ANSI = /\x1b\[[0-9;?]*[A-Za-z]/g;
const PROGRESS = /%|\d\s*\/\s*\d|\d\s*[kKMGT]i?B|[█▓▒░━╸╺⠀-⣿]|[=#]{2,}/;

export function collapseProgress(text: string): string {
  if (!text.includes("\r")) return text;
  return text.split("\n").map(line => {
    const ending = line.endsWith("\r") ? "\r" : "";
    const body = ending ? line.slice(0, -1) : line;
    return body.includes("\r") ? latestStates(body.split("\r")).join("\r") + ending : line;
  }).join("\n");
}

function latestStates(states: readonly string[]): readonly string[] {
  return states.filter(state => state.replace(ANSI, "").trim())
    .filter((state, index, all) => index === all.length - 1 || !sameProgress(state, all[index + 1]!));
}

function sameProgress(state: string, next: string): boolean {
  const [a, b] = [state.replace(ANSI, ""), next.replace(ANSI, "")];
  if (letters(a) !== letters(b)) return false;
  return PROGRESS.test(a) && PROGRESS.test(b) || Boolean(letters(a)) && !/\d/.test(a + b);
}

function letters(text: string): string {
  return text.replace(/[^\p{L}]/gu, "");
}
