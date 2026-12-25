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

## Tetti

Valgono per ogni richiesta, agenti compresi. Al tetto Talos si ferma e lo dice; una nuova richiesta riparte da zero.

| Variabile | Opzione | Effetto |
|---|---|---|
| `TALOS_LIMIT_TURNS` | `--max-turns` | Numero massimo di turni. |
| `TALOS_LIMIT_TOKENS` | `--max-tokens` | Numero massimo di token. |
| `TALOS_LIMIT_COST` | `--max-cost` | Spesa massima in dollari. Con un modello di cui non si conosce il prezzo viene rifiutata. |

Il controllo avviene alla fine di ogni turno, quindi l'ultimo puo' superare di poco il tetto.

Si impostano anche senza variabili: con `/limits` nelle chat dell'app desktop e degli editor (`/limits cost 5`,
`/limits tokens 500000`, `/limits turns 20`, `off` per togliere), oppure nella barra laterale dell'app quando mostra un
terminale Talos. In entrambi i casi si vede quanto resta. La scelta e' salvata in `limits` della configurazione e vale per
tutte le sessioni dalla richiesta successiva. Variabili e opzioni vincono sul valore salvato finche' non lo si cambia da li'.

## Rete aziendale

| Variabile | Effetto |
|---|---|
| `TALOS_HTTP_PROXY` | Proxy da usare. Senza, valgono `HTTPS_PROXY` e `HTTP_PROXY`. Gli indirizzi locali e quelli in `NO_PROXY` restano diretti. |
| `TALOS_CA_FILE` | File PEM con le autorita' interne, in aggiunta a quelle normali. |
| `TALOS_SYSTEM_CA` | Accende le autorita' installate nel sistema. |
| `TALOS_CLIENT_CERT` | Certificato con cui Talos si presenta ai server che lo chiedono. |
| `TALOS_CLIENT_KEY` | Chiave del certificato. Senza, si cerca nello stesso file. |
| `TALOS_CLIENT_KEY_PASSPHRASE` | Password della chiave. |
| `TALOS_CLIENT_CERT_HOSTS` | Server a cui mostrare il certificato, separati da virgola. Senza, tutti. |

## Tracce OpenTelemetry

Spente finche' non le accendi. Contengono tempi, modello, token, spesa e strumenti usati, mai il testo.

| Variabile | Effetto |
|---|---|
| `TALOS_OTEL` | Accende le tracce. |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | Dove inviarle. Predefinito `http://localhost:4318`. |
| `OTEL_EXPORTER_OTLP_TRACES_ENDPOINT` | Indirizzo completo, al posto di quello sopra. |
| `OTEL_EXPORTER_OTLP_HEADERS`, `OTEL_EXPORTER_OTLP_TRACES_HEADERS` | Intestazioni, come `nome=valore,nome=valore`. |
| `OTEL_SERVICE_NAME`, `OTEL_RESOURCE_ATTRIBUTES` | Come si presenta Talos. |

## Claude su Amazon Bedrock e Google Vertex

| Variabile | Effetto |
|---|---|
| `TALOS_BEDROCK` | Accende Bedrock. I modelli si scrivono `amazon-bedrock/<modello>`. |
| `AWS_REGION`, `AWS_PROFILE` | Regione e profilo. Le credenziali sono quelle normali di AWS. |
| `AWS_BEARER_TOKEN_BEDROCK` | Chiave di Bedrock, al posto delle credenziali. Da sola accende il servizio. |
| `TALOS_VERTEX` | Accende Vertex. I modelli si scrivono `google-vertex-anthropic/<modello>`. |
| `GOOGLE_VERTEX_PROJECT`, `GOOGLE_VERTEX_LOCATION` | Progetto e regione. |
| `GOOGLE_APPLICATION_CREDENTIALS` | File delle credenziali. Senza, valgono quelle di `gcloud`. |

## OpenAI su Azure

| Variabile | Effetto |
|---|---|
| `AZURE_OPENAI_ENDPOINT` | Indirizzo della risorsa, per esempio `https://ditta.openai.azure.com`. Basta anche il nome in `AZURE_RESOURCE_NAME`. Accende il servizio. |
| `AZURE_OPENAI_DEPLOYMENTS` | Nomi delle distribuzioni, separati da virgole. I modelli si scrivono `azure/<distribuzione>`. |
| `AZURE_OPENAI_API_KEY` | Chiave della risorsa. Senza, si usa l'accesso aziendale. |
| `AZURE_TENANT_ID`, `AZURE_CLIENT_ID`, `AZURE_CLIENT_SECRET` | Accesso con un'applicazione registrata in Entra ID. Al posto del segreto vale `AZURE_FEDERATED_TOKEN_FILE`. |
| `AZURE_OPENAI_AD_TOKEN` | Gettone di accesso gia' pronto. |
| `AZURE_OPENAI_SCOPE`, `AZURE_AUTHORITY_HOST` | Ambito e indirizzo di accesso, per i cloud nazionali. |

Senza chiave e senza applicazione vale l'accesso di `az login`. All'identita' serve il ruolo `Cognitive Services OpenAI User`.
Si usa l'indirizzo `/openai/v1` della risorsa: le versioni con `api-version` non servono.

## Comodita'

Si cambiano anche da `/config`. La variabile, se presente, vince.

| Variabile | Predefinito | Effetto |
|---|---|---|
| `TALOS_KEEP_AWAKE` | spento | Il computer non si sospende da solo mentre Talos lavora. |
| `TALOS_VIM` | spento | Tasti Vim nel campo di scrittura. Si cambia anche con `/vim`. |

Per decidere queste cose su tutti i computer di un'azienda c'e' [un file apposta](regole-aziendali.md).
