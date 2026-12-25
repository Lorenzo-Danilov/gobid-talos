export function compactTokenCount(count: number): string {
  if (count < 1000) return `${count}`;
  const million = count >= 1_000_000, value = count / (million ? 1_000_000 : 1000);
  return `${value >= 10 ? Math.round(value) : value.toFixed(1)}${million ? "M" : "k"}`;
}

export function roundTokenCount(count: number): string {
  if (count < 1_000_000) return count >= 1000 ? `${Math.round(count / 1000)}k` : `${count}`;
  const value = count / 1_000_000;
  return `${Number.isInteger(value) ? value : value.toFixed(1)}M`;
}
