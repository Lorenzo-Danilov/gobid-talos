import { errorText } from "./values.js";

export const AUTO_COMPACTION_ATTEMPTS = 3;
const failures = new WeakMap<object, number>();

export function autoCompactionGaveUp(session: object): boolean { return (failures.get(session) ?? 0) >= AUTO_COMPACTION_ATTEMPTS; }

export function recordAutoCompactionSuccess(session: object): void { failures.delete(session); }

export function recordAutoCompactionFailure(session: object, error: unknown): string {
  const count = (failures.get(session) ?? 0) + 1;
  failures.set(session, count);
  const detail = errorText(error);
  return count >= AUTO_COMPACTION_ATTEMPTS
    ? `Compattazione automatica sospesa dopo ${count} tentativi falliti (${detail}). Usa /compact per riprovare o /clear per ripartire.`
    : `Compattazione automatica non riuscita (${detail}); riprovo piu' avanti (${count}/${AUTO_COMPACTION_ATTEMPTS}).`;
}

export function resetAutoCompaction(session: object): void { failures.delete(session); }
