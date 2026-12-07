import type { StorageIssue } from "../core/storage-health.js";
import { tr } from "./i18n.js";
import { wrapText } from "./terminal-text.js";

function reason(code: string): string {
  switch (code) {
    case "ENOSPC": return tr("disco pieno", "disk full");
    case "EDQUOT": return tr("quota disco esaurita", "disk quota exceeded");
    case "EACCES": case "EPERM": return tr("permesso negato", "permission denied");
    case "EROFS": return tr("disco in sola lettura", "read-only filesystem");
    case "EIO": return tr("errore di lettura/scrittura", "I/O error");
    case "ENOENT": case "ENOTDIR": case "EISDIR": return tr("percorso non disponibile", "path unavailable");
    case "EMFILE": case "ENFILE": return tr("troppi file aperti", "too many open files");
    case "EBUSY": return tr("file occupato", "file busy");
    default: return tr("errore di salvataggio", "storage error");
  }
}

export function storageWarning(issues: readonly StorageIssue[], columns: number, paint = (text: string) => text): string[] {
  const issue = issues.find(item => !item.recovered && item.kind === "transcript")
    ?? issues.find(item => !item.recovered) ?? issues[0];
  if (!issue) return [];
  const target = issue.kind === "transcript" ? tr("conversazione", "conversation")
    : issue.kind === "queue" ? tr("coda", "queue") : issue.kind==='model-context'?tr('contesto del modello','model context'):tr("consumi token", "token usage");
  const detail = reason(issue.code) + (issue.code === "UNKNOWN" ? "" : ` - ${issue.code}`);
  const text = issue.recovered
    ? tr("Salvataggio {target} ripreso · alcuni dati precedenti potrebbero mancare", "Saving {target} resumed · some earlier data may be missing", { target })
    : columns < 65
      ? tr("{target}: dati non salvati ({code})", "{target}: data not saved ({code})", { target, code: issue.code === "UNKNOWN" ? detail : issue.code })
      : tr("Salvataggio {target} fallito ({reason}) · i dati recenti potrebbero non essere salvati", "Saving {target} failed ({reason}) · recent data may not be saved", { target, reason: detail });
  return wrapText("! " + text, Math.max(1, columns - 3), true).map(row => paint("  " + row));
}
