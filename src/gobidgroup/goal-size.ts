export function looksBigGoal(text: string): boolean {
  const t = text.trim();
  if (t.length >= 240) return true;
  if (t.split("\n").filter((l) => l.trim()).length >= 4) return true;
  const signals = (t.match(/\b(e poi|inoltre|vari|varie|multipl|in parallelo|workstream|diverse|diversi|piu'|più|oltre a)\b/gi) ?? []).length;
  return signals >= 2;
}
