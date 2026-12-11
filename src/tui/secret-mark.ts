export const SECRET_PLACEHOLDER = /<vault:redacted>|<segreto: [^<>\n]{1,120}>|<chiave privata[^<>\n]{0,120}>|<riga nascosta>/g;

const SGR = /\x1b\[[0-9;]*m/g;
const RESET = "\x1b[0m";
export const SECRET_CHIP = "\x1b[48;5;94m\x1b[38;5;230m";

function activeStyle(prefix: string): string {
  let style = "";
  for (const match of prefix.matchAll(SGR)) {
    const code = match[0];
    style = code === RESET || code === "\x1b[m" ? "" : style + code;
  }
  return style;
}

export function hasSecretPlaceholder(line: string): boolean {
  SECRET_PLACEHOLDER.lastIndex = 0;
  const found = SECRET_PLACEHOLDER.test(line);
  SECRET_PLACEHOLDER.lastIndex = 0;
  return found;
}

export function markSecretPlaceholders(line: string, chip = SECRET_CHIP): string {
  if (!line.includes("<") || !hasSecretPlaceholder(line)) return line;
  if (line.includes(chip)) return line;
  return line.replace(SECRET_PLACEHOLDER, (match, offset: number) => `${chip}${match}${RESET}${activeStyle(line.slice(0, offset))}`);
}
