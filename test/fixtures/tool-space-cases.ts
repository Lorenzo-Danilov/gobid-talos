export interface ToolSpaceCase {
  readonly expect: string;
  readonly query: Readonly<Record<string, number>>;
  readonly text: string;
}

export const TOOL_SPACE_CASES: readonly ToolSpaceCase[] = [
  { expect: "read_file", query: { lettura: 1, file: 1 }, text: "leggi un file di testo" },
  { expect: "edit_file", query: { scrittura: 1, file: 1, codice: 0.5 }, text: "sostituisci una stringa in un file" },
  { expect: "write_file", query: { scrittura: 1, file: 1 }, text: "scrivi o crea un file" },
  { expect: "grep", query: { ricerca: 1, codice: 0.6 }, text: "cerca un pattern nel contenuto" },
  { expect: "glob", query: { ricerca: 1, file: 1 }, text: "trova file per nome con un pattern" },
  { expect: "list_dir", query: { file: 1, lettura: 1 }, text: "elenca una cartella" },
  { expect: "bash", query: { shell: 1 }, text: "esegui un comando nel workspace" },
  { expect: "bash_output", query: { shell: 1, lettura: 1 }, text: "output di un comando in background" },
  { expect: "process_stop", query: { shell: 1, scrittura: 0.5 }, text: "ferma una shell" },
  { expect: "web_fetch", query: { rete: 1, lettura: 1 }, text: "scarica una pagina web da un url" },
  { expect: "browser_open", query: { browser: 1, rete: 1 }, text: "naviga un sito" },
  { expect: "browser_screenshot", query: { browser: 1, media: 1 }, text: "screenshot della pagina" },
  { expect: "computer_click", query: { desktop: 1, scrittura: 0.5 }, text: "click con il mouse sul desktop" },
  { expect: "computer_fill", query: { desktop: 1, scrittura: 0.8 }, text: "scrivi in un campo di una finestra" },
  { expect: "gobidgroup_plan", query: { piano: 1, scrittura: 0.5 }, text: "definisci i passaggi del piano" },
  { expect: "gobidgroup_mark", query: { piano: 1, scrittura: 0.7 }, text: "segna una attivita come completata" },
  { expect: "gobidgroup_status", query: { piano: 1, lettura: 1 }, text: "leggi il piano e i task aperti" },
  { expect: "memory_save", query: { memoria: 1, scrittura: 1 }, text: "salva una memoria del progetto" },
  { expect: "recall", query: { memoria: 1, ricerca: 1 }, text: "cerca nella memoria archiviata" },
  { expect: "agent", query: { agenti: 1 }, text: "avvia un sub agent in background" },
  { expect: "ask_user", query: { utente: 1 }, text: "chiedi all'utente una decisione" },
  { expect: "skill_create", query: { estensioni: 1, scrittura: 1 }, text: "crea una skill" },
  { expect: "plugin_install", query: { estensioni: 1, scrittura: 1 }, text: "installa un plugin" },
  { expect: "mcp_add", query: { estensioni: 1, rete: 1, scrittura: 1 }, text: "aggiungi un server mcp" },
  { expect: "hook_create", query: { estensioni: 1, automazione: 1, scrittura: 1 }, text: "crea un hook su un evento" },
  { expect: "vault_request", query: { segreti: 1, utente: 1 }, text: "chiedi una password all'utente" },
  { expect: "vault_generate", query: { segreti: 1, scrittura: 1 }, text: "genera un token casuale" },
  { expect: "vault_env_import", query: { segreti: 1, file: 1 }, text: "importa le variabili del file .env nel vault" },
  { expect: "schedule", query: { automazione: 1 }, text: "pianifica un prompt con cron" },
  { expect: "code_map", query: { codice: 1, ricerca: 1 }, text: "code map e wiki del codice" },
  { expect: "image_generate", query: { media: 1, scrittura: 1 }, text: "genera un'immagine" },
];
