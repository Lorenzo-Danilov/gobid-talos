const ERROR_LINE = /(?:^|\s)(?:[A-Za-z]*(?:Error|Exception)|error|errore|fatal|panic)(?:\s*\[[^\]]*\])?\s*:/i;

export function resultHeadline(rows: readonly string[], failed: boolean): string {
  return (failed ? rows.find(row => ERROR_LINE.test(row)) : undefined) ?? rows[0] ?? "";
}
