# Variabili d'ambiente dell'agente

Le variabili che cambiano come lavora l'agente: revisori, contesto, team, strumenti.
Non e' l'elenco completo: quelle per interfaccia, plugin, backend e aggiornamenti si trovano cercando `TALOS_` in `src/`.
"Spegne" vuol dire uno fra `0`, `off`, `false`, `no`; "accende" uno fra `1`, `on`, `true`, `yes`.

## Fine del lavoro e revisori

Ogni controllo fa almeno una richiesta in piu' al modello.

| Variabile | Predefinito | Effetto |
|---|---|---|
| `TALOS_COMPLETENESS` | acceso | Con un obiettivo grande controlla se manca qualcosa e riprende. Vale anche per `talos -p`. |
| `TALOS_COMPLETENESS_ROUNDS` | 2 | Quante volte al massimo ripete il controllo. |
| `TALOS_REVIEWER` | acceso | Riorganizza le attivita rimaste in un piano. Solo nel terminale. |
| `TALOS_REVIEWER_MIN_ROOMS` | 5 | Attivita minime nel piano perche' il revisore parta. |
| `TALOS_SELF_IMPROVE` | spento | Confronta il lavoro con la Vision e propone miglioramenti. |
| `TALOS_SELF_IMPROVE_ROUNDS` | 2 | Giri di miglioramento. |
| `TALOS_SELF_IMPROVE_THRESHOLD` | 85 | Allineamento, da 0 a 100, oltre il quale si ferma. |
| `TALOS_SELF_IMPROVE_MAX` | 8 | Proposte per giro, al massimo 32. |
| `TALOS_KINGDOM_KPI_ROUNDS` | 1 | Giri della verifica finale di un piano del team. |
| `TALOS_KINGDOM_KPI_THRESHOLD` | 80 | Punteggio minimo per dare il piano per consegnato. |
| `TALOS_MAX_AUTOCONTINUE` | 4 | Continuazioni automatiche quando la risposta raggiunge il limite. |
| `TALOS_MAX_COMPLETION_REPAIRS` | 2 | Richiami quando l'agente si ferma con attivita aperte, al massimo 8. |

## Contesto e memoria

| Variabile | Predefinito | Effetto |
|---|---|---|
| `TALOS_CONTEXT_PACK_INLINE` | spento | Mette nel prompt i ricordi scelti. Da spento il modello riceve solo un rimando a `recall` e la selezione non viene calcolata. |
| `TALOS_CTX_LEARN` | `deferred` | Come si adattano i pesi della selezione: `online`, `deferred`, oppure spento. Serve solo con la variabile sopra. |
| `TALOS_CTX_PLACEMENT` | `turn` | `system` sposta il contesto variabile nel prompt di sistema e perde la cache a ogni turno. |
| `TALOS_SHARED_PROJECT_MEMORY` | spento | `1` condivide la memoria fra le sessioni dello stesso progetto. |
| `TALOS_LARGE_WINDOW_AUTOCOMPACT` | acceso | Con una finestra da un milione compatta a 400.000 token. |
| `TALOS_AUTOCOMPACT_PCT_OVERRIDE` | 92 | Percentuale della finestra a cui compattare. Se impostata, il limite sopra non vale. |
| `TALOS_COMPACT_MODEL` | quello della sessione | Modello che scrive il riassunto. |
| `TALOS_TOOLOUT_COMPRESS` | acceso | Accorcia le uscite lunghe degli strumenti. |

## Modello, team e strumenti

| Variabile | Predefinito | Effetto |
|---|---|---|
| `TALOS_EFFORT_ROUTING` | acceso | Abbassa l'impegno nei passi di sola lettura. Non vale per Anthropic e Claude Code. |
| `TALOS_SUBAGENT_EFFORT` | nessuno | Impegno dei sub agent: `none`, `minimal`, `low`, `medium`, `high`, `xhigh`, `max`. |
| `TALOS_KINGDOM_CONCURRENCY` | 8 | Collaboratori di un piano al lavoro insieme. |
| `TALOS_MAX_CONCURRENT_SUBAGENTS` | 64, 32 con poca memoria | Sub agent attivi insieme, da 1 a 256. |
| `TALOS_TOOL_CONCURRENCY` | 4 | Strumenti eseguiti insieme, al massimo 16. |

## Ricerca web e contenuti multimediali

Le chiavi si leggono dall'ambiente o dalle credenziali salvate in Talos. Ogni richiesta a pagamento chiede conferma.

| Variabile | Predefinito | Effetto |
|---|---|---|
| `TALOS_PERPLEXITY_API_KEY` | nessuna | Chiave di Perplexity, usata per la ricerca web quando nessun account ha la ricerca nativa. Vale anche `PERPLEXITY_API_KEY`. |
| `TALOS_WEB_SEARCH_MODEL` | automatico | Modello per la ricerca web; `perplexity` usa sempre Perplexity. |
| `TALOS_OPENROUTER_IMAGE_MODEL` | `minimax/minimax-h3-image` | Modello per le immagini con OpenRouter. |
| `TALOS_TRANSCRIBE_MODEL` | `gpt-transcribe` | Modello OpenAI per trascrivere un file audio. |
| `TALOS_SPEECH_MODEL` | `elevenlabs/eleven-v4-turbo` | Modello OpenRouter per la voce; con un altro modello va indicata la voce. |
| `TALOS_VIDEO_MODEL` | `bytedance/seedance-2.6-flash` | Modello OpenRouter per i video. |
