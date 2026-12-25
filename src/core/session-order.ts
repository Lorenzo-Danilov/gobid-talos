export const PINNED_MARK = "★";

export function pinnedFirst<T extends { readonly pinned?: boolean }>(sessions: readonly T[]): T[] {
  return [...sessions.filter((session) => session.pinned), ...sessions.filter((session) => !session.pinned)];
}

export function pinnedLabel(title: string, pinned: boolean | undefined): string {
  return pinned ? `${PINNED_MARK} ${title}` : title;
}
