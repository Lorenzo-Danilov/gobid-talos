export function durationLabel(ms: number | undefined): string {
  return ms === undefined ? "" : ms < 60000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.floor(ms / 60000)} min ${Math.round(ms % 60000 / 1000)} s`;
}
