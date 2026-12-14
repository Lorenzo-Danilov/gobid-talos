import { tr } from "./i18n.js";
import { QUESTION_CHAT, QUESTION_SKIPPED } from "../core/user-input.js";

const INCOMPLETE = /^Task incompleto: restano (.+)\. Il turno e' stato fermato senza dichiarare un falso completamento; riprendilo nella stessa sessione\.$/;

export function incompletePlanTasks(message: string): readonly string[] {
  const match = INCOMPLETE.exec(message.trim());
  return match ? match[1]!.split(", ").map(item => item.trim()).filter(Boolean) : [];
}

function taskRef(task: string): string {
  return task.replace(/\s*\([^)]*\)$/, "");
}

export function incompletePlanQuestion(tasks: readonly string[]): { readonly title: string; readonly options: readonly string[] } {
  const refs = tasks.map(taskRef).join(", ");
  const title = tasks.length === 1
    ? tr("Il modello si e' fermato ma non ha segnato come conclusa l'attivita' {refs}. Cosa vuoi fare?", "The model stopped but did not mark the task {refs} as done. What do you want to do?", { refs })
    : tr("Il modello si e' fermato ma restano aperte le attivita' {refs}. Cosa vuoi fare?", "The model stopped but the tasks {refs} are still open. What do you want to do?", { refs });
  return { title, options: [
    tr("Verifica e segna completata", "Verify and mark it done"),
    tr("Prosegui il lavoro rimasto", "Continue the remaining work"),
  ] };
}

export function incompletePlanPrompt(answer: string | null, tasks: readonly string[]): string | null {
  if (answer === null || answer === QUESTION_SKIPPED || answer === QUESTION_CHAT) return null;
  const [confirm, resume] = incompletePlanQuestion(tasks).options;
  const refs = tasks.map(taskRef).join(", ");
  if (answer === confirm) return tr("Verifica l'esito di {refs}: se il lavoro e' concluso segnala completata con le prove, altrimenti completalo.", "Check the outcome of {refs}: if the work is done mark it completed with evidence, otherwise finish it.", { refs });
  if (answer === resume) return tr("Prosegui con le attivita' rimaste: {refs}.", "Continue with the remaining tasks: {refs}.", { refs });
  return answer.trim() || null;
}
