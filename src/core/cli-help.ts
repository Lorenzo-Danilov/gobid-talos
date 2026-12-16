export function cliHelp(): string {
  return `Talos - agente GobidGroup da terminale

USO
  talos [opzioni]
  talos --print [opzioni] "prompt"
  talos --rpc [opzioni]
  talos --acp [opzioni]
  talos --doctor
  talos --work [--work-verify "npm test"] [--work-max N] [--work-minutes N]
  talos storage clean [--dry-run]   ripulisce e compatta lo storico in ~/.talos
  talos mcp                         server MCP (con MCP App) per comandare le Talos aperte da Claude Desktop
  talos update [versione]           installa l'ultima release o la versione indicata

MODALITA'
  -p, --print                 esegue un prompt one-shot
      --rpc                   protocollo JSONL su stdin/stdout
      --acp                   Agent Client Protocol su stdin/stdout (T3 Code, Zed, ...)
      --login                 apre la TUI per accedere a un provider (usato dal login ACP)
      --init-only             esegue Setup e SessionStart, poi esce senza modello
      --init                  esegue Setup prima di --print
      --maintenance           esegue Setup maintenance prima di --print
      --doctor                diagnostica ambiente (provider, modello, sessioni)
      --json                  emette AgentEvent JSONL (print/RPC/work) o il report doctor

LAVORO AUTONOMO (il ciclo sta fuori dalla conversazione)
      --work                  prende le unita' dalla coda, una per agente NUOVO
      --work-list             mostra la coda (stati, lease, tentativi) e esce
      --work-scope <nome>     coda e memoria condivisa del progetto (default: default)
      --work-verify <cmd>     comando che decide se un'unita' e' fatta (exit code)
      --work-max <N>          quante unita' al massimo in questo giro (default 25)
      --work-minutes <N>      smette di rivendicare dopo N minuti

MODELLO E CONTESTO
  -m, --model <provider/id>   seleziona provider e modello
      --advisor <modello|off> advisor tool per questa sessione (opus, sonnet, fable o id)
  -C, --cwd <path>            workspace seguito
      --add-dir <path>        aggiunge una root allo stesso workspace (ripetibile)
      --vibe <profilo>        classic oppure un profilo personale custom-<nome>
                             crea e modifica i profili con /vibe
      --config <path>         config esplicita
      --prompt-template <p>   directory/file template aggiuntivo (ripetibile)
      --skill <path>          skill aggiuntiva (ripetibile)
      --no-skills             disabilita discovery skill

SESSIONE E SICUREZZA
  -c, --continue              riprende l'ultima sessione
      --resume [id]           riprende id; senza id apre il picker TUI
      --session-id <id>       usa una sessione specifica
      --name <nome>           assegna un nome alla sessione
      --approve               considera fidate le risorse locali
      --no-approve            nega le risorse locali
      --yolo                  auto-approva i tool (anche in TUI; usare con cautela)
      --safe-mode             spegne i plugin installati dalla persona, tiene quelli gestiti
      --plugin-dir <path>     carica un plugin da una cartella solo per questa sessione (ripetibile)
      --plugin-url <url>      clona un plugin da un repository Git HTTPS solo per questa sessione
      --dev                   salta lingua e termini all'avvio (sviluppo locale)
      --exclude-tools <a,b>   rimuove tool dal registry

ALTRO
  -h, --help                  mostra questo aiuto
  -V, --version               mostra la versione
      --                      termina il parsing delle opzioni

I flag delle estensioni sono accettati dopo il bootstrap. Per un valore usa
la forma non ambigua --nome=valore.`;
}
