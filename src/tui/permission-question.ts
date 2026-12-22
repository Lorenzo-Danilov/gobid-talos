import { tr } from "./i18n.js";

export const isCommandPermission = (action: string): boolean => action === "bash";

export function permissionQuestion(action: string): string {
  switch (action) {
    case "bash": return tr("Posso eseguire questo comando?", "Can I run this command?");
    case "run_program": return tr("Posso eseguire questo programma?", "Can I run this program?");
    case "edit_file": case "write_file": case "file_change": return tr("Posso modificare questo file?", "Can I change this file?");
    case "web_fetch": return tr("Posso aprire questo indirizzo?", "Can I open this address?");
    case "sandbox_escape": return tr("Posso uscire dalla sandbox per questa azione?", "Can I leave the sandbox for this action?");
    case "computer_use": return tr("Posso usare il computer al posto tuo?", "Can I use the computer for you?");
    case "computer_use_secret": return tr("Posso scrivere questi valori protetti nella finestra?", "Can I type these protected values into the window?");
    case "permission_rule_ask": case "hook_permission_request": return tr("Posso procedere?", "Can I go ahead?");
    default: return tr("Consenti: {p0}", "Allow: {p0}", { p0: action });
  }
}
