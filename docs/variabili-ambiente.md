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
| `TALOS_REQUIREMENTS` | acceso | Con una richiesta ampia invita a fissare obiettivo e requisiti con `gobidgroup_vision`; i criteri aperti contano nel controllo di fine lavoro. |
| `TALOS_REQUIREMENTS_MAX` | 12 | Requisiti al massimo in una visione. |
| `TALOS_OBJECTIVE_REVISION` | acceso | A fine lavoro confronta il risultato con la visione e riprende dai requisiti aperti. I giri sono quelli di `TALOS_COMPLETENESS_ROUNDS`. |
| `TALOS_PROACTIVE_TOOLS` | acceso | Quando lo stesso comando a mano, la stessa sequenza o lo stesso errore torna tre volte, invita l'agente a crearsi uno script, una skill o un'estensione. Al massimo tre inviti per sessione. |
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
| `TALOS_AGENT` | nessuno | Agente principale della chat, come `--agent`. Nel file di impostazioni dell'utente: `agent`. |
| `TALOS_PLUGIN_SUGGESTIONS` | acceso | Suggerisce i plugin dei cataloghi salvati adatti al lavoro in corso. Il confronto avviene solo sul computer. |
| `TALOS_OFFLINE` | spento | Nessuna rete non necessaria: niente controllo aggiornamenti, novita', catalogo dei modelli e aggiornamento dei marketplace. Come `--offline`. |
| `TALOS_SYSTEM_PROMPT` | istruzioni di Talos | Testo che sostituisce le istruzioni di base, come `--system-prompt`. |
| `TALOS_SYSTEM_APPEND` | vuoto | Istruzioni aggiunte a quelle di base, come `--append-system-prompt`. |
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
| `TALOS_EFFORT` | quello di `/effort` | Livello di ragionamento del modello: `none`, `minimal`, `low`, `medium`, `high`, `xhigh`, `max`. `--effort` lo imposta per un solo avvio e segnala i livelli che il modello non accetta. |
| `TALOS_FALLBACK_MODEL` | quello di `/fallback`, altrimenti nessuno | Modelli di riserva, fino a tre separati da virgola, come `servizio/modello`. Talos li usa quando il modello scelto è sovraccarico o la quota è finita. Dopo un sovraccarico riprova il primo modello passati 5 minuti; dopo una quota finita al suo reset, o passati 15 minuti se il servizio non lo comunica. `--fallback-model` li imposta per un solo avvio. |
| `TALOS_PERM_MODE` | `normal` | Modalita' dei permessi all'avvio: `normal`, `plan`, `acceptEdits`, `auto`, `dontAsk`, `bypassPermissions`. Con `talos -p` `bypassPermissions` vale solo insieme a `--yolo`. |
| `TALOS_PROVIDER_FIRST_TOKEN_MS` | 600000 | Attesa massima, in millisecondi, della prima parte della risposta. |
| `TALOS_PROVIDER_STREAM_IDLE_MS` | 120000 | Pausa massima, in millisecondi, fra una parte e l'altra della risposta. |
| `TALOS_PROVIDER_TIMEOUT_MS` | nessuno | Durata massima, in millisecondi, di una richiesta al modello. |
| `TALOS_TITLE_MODEL` | quello di `/model title`, altrimenti il modello della chat | Modello che scrive i titoli delle chat, come `servizio/modello`: conviene uno economico. Se non e' disponibile si usa quello della chat. |
| `TALOS_RESPONSE_STYLE` | quello di `/style`, altrimenti `default` | Come scrive il modello: `default`, `concise`, `explanatory`, `learning`, `formal`. |
| `TALOS_RESPONSE_LANGUAGE` | quella di `/reply-language`, altrimenti quella in cui scrivi | Lingua delle risposte del modello, separata da quella dell'interfaccia. `auto` segue la tua. |
| `TALOS_ANTHROPIC_THREADS` | spento | Con `1`, sull'API Anthropic con chiave i turni successivi mandano solo i messaggi nuovi. Il servizio conserva la conversazione fino a un'ora: non adatto a chi ha la conservazione zero dei dati. |
| `TALOS_APPLY_PATCH` | acceso con i modelli GPT dalla versione 5 | `1` offre `apply_patch` a ogni modello, `0` a nessuno. |
| `TALOS_STRICT_TOOLS` | quello di `strictTools`, altrimenti spento | `1` chiede a OpenAI, Anthropic (con chiave) e Cerebras di rispettare alla lettera lo schema degli strumenti che lo permettono. La prima richiesta puo' essere piu' lenta. Se il servizio rifiuta uno schema, Talos rimanda senza e non riprova con quel modello fino al riavvio. |
| `TALOS_EFFORT_ROUTING` | acceso | Abbassa l'impegno nei passi di sola lettura. Non vale per Anthropic e Claude Code. |
| `TALOS_SUBAGENT_EFFORT` | nessuno | Impegno dei sub agent: `none`, `minimal`, `low`, `medium`, `high`, `xhigh`, `max`. |
| `TALOS_TOOLS` | tutti | Gli unici strumenti concessi, separati da virgola. `mcp__server__*` indica tutti quelli di un server MCP, `none` nessuno. Vale anche per sub agent, plugin e server MCP. `--tools` lo imposta per un solo avvio. |
| `TALOS_EXCLUDE_TOOLS` | nessuno | Strumenti tolti, separati da virgola. Vince su `TALOS_TOOLS`. `--exclude-tools` lo imposta per un solo avvio. |
| `TALOS_BACKGROUND_AGENTS` | acceso | Con `0` Talos aspetta il risultato di ogni sub agent invece di lasciarlo lavorare in background. |
| `TALOS_KINGDOM_CONCURRENCY` | 8 | Collaboratori di un piano al lavoro insieme. |
| `TALOS_MAX_CONCURRENT_SUBAGENTS` | 64, 32 con poca memoria | Sub agent attivi insieme, da 1 a 256. |
| `TALOS_TOOL_CONCURRENCY` | 4 | Strumenti eseguiti insieme, al massimo 16. |
| `TALOS_REPEAT_STOP` | 6 | Dopo quante chiamate uguali di fila, con lo stesso risultato, l'agente si ferma e lo spiega. Prima riceve due richiami. Minimo 3; `off` lo spegne. Le attese (processi, monitor, `sleep`) non contano. |
| `TALOS_COMMAND_MEMORY_MB` | `commandMemoryMb` in config.json, altrimenti nessuno | Memoria massima, in MB, di un comando avviato da Talos e dei processi che apre; minimo 128. Serve Linux con systemd e cgroup v2: altrove il comando parte senza tetto e Talos lo segnala una volta. Non vale per i comandi scritti da te con `!` ne' per quelli eseguiti dentro l'editor. |
| `TALOS_TERMINAL_MAX` | 4 | Terminali interattivi aperti insieme, al massimo 16. |

## Ricerca web e contenuti multimediali

Le chiavi si leggono dall'ambiente o dalle credenziali salvate in Talos. Ogni richiesta a pagamento chiede conferma.

| Variabile | Predefinito | Effetto |
|---|---|---|
| `TALOS_PERPLEXITY_API_KEY` | nessuna | Chiave di Perplexity, usata per la ricerca web quando nessun account ha la ricerca nativa. Vale anche `PERPLEXITY_API_KEY`. |
| `TALOS_ANTHROPIC_BASE_URL` | nessuna | Indirizzo di un gateway che parla come Anthropic. |
| `TALOS_ANTHROPIC_AUTH_TOKEN` | nessuna | Token inviato al gateway come `Authorization: Bearer`, al posto della chiave API. Vale anche `ANTHROPIC_AUTH_TOKEN`. Conta solo con `TALOS_ANTHROPIC_BASE_URL`: non viene mai inviato ad Anthropic. |
| `TALOS_WEB_SEARCH_MODEL` | automatico | Modello per la ricerca web; `perplexity` usa sempre Perplexity. |
| `TALOS_OPENROUTER_IMAGE_MODEL` | `minimax/minimax-h3-image` | Modello per le immagini con OpenRouter. |
| `TALOS_TRANSCRIBE_MODEL` | `gpt-transcribe` | Modello OpenAI per trascrivere un file audio. |
| `TALOS_SPEECH_MODEL` | `elevenlabs/eleven-v4-turbo` | Modello OpenRouter per la voce; con un altro modello va indicata la voce. |
| `TALOS_VIDEO_MODEL` | `bytedance/seedance-2.6-flash` | Modello OpenRouter per i video. |

## Server MCP

| Variabile | Predefinito | Effetto |
|---|---|---|
| `TALOS_MCP_LAZY` | spento | `1` avvia i server locali solo quando serve un loro strumento. Per un solo server si sceglie in `/mcp` oppure con `"startup": "lazy"` nella sua configurazione. |
| `TALOS_MCP_PROGRESS_MAX_MINUTES` | 30 | Durata massima di una richiesta che continua a mandare avanzamenti. Senza avanzamenti si ferma dopo 2 minuti, o dopo 30 se la chiamata può proseguire in background. |
| `TALOS_MCP_BACKGROUND_SECONDS` | 120 | Dopo quanti secondi una chiamata MCP lenta prosegue in background: il risultato arriva da solo e `/mcp-tasks` la mostra o la ferma. `0` la tiene in attesa. Vale nel terminale, non per i sub agent né con `--print`. |
| `TALOS_MCP_SAMPLING` | acceso | `0` impedisce ai server di chiedere testo al tuo modello. Da acceso ogni richiesta chiede conferma; senza nessuno che risponde viene rifiutata, a meno di una regola `mcp_sampling(nome-server)`. |
| `TALOS_MCP_SAMPLING_MAX_TOKENS` | 4096 | Lunghezza massima di ogni risposta data a un server. |
| `TALOS_MCP_SAMPLING_MAX_REQUESTS` | 10 | Richieste massime per server in una sessione. |
| `TALOS_MCP_CLIENT_METADATA_URL` | quello di Talos | Indirizzo pubblico del documento con cui Talos si presenta ai server con accesso OAuth. `off` lo spegne e usa la registrazione. Per un solo server: `oauth.clientMetadataUrl`. |

Ogni server puo' avere i suoi tempi nella configurazione, in millisecondi: `"startupTimeout"` per l'avvio (predefinito 10000) e `"timeout"` per ogni chiamata. Senza `"timeout"` una chiamata si ferma dopo 2 minuti di silenzio; con `"timeout"` si ferma a quel tempo anche se il server manda avanzamenti. Il tempo in cui il server aspetta una tua risposta non conta.

Con `"alwaysLoad": true` gli strumenti di un server sono sempre visibili al modello, che li chiama subito invece di cercarli: ogni richiesta usa pero' piu' token. Si sceglie anche in `/mcp`. Gli strumenti con un nome oltre 64 caratteri o con un punto restano da cercare.

Il documento da pubblicare e' pronto in [oauth/talos-mcp-client.json](oauth/talos-mcp-client.json), ma non e' ancora online: finche' non lo e', lascia vuota la variabile. L'indirizzo pubblicato deve essere identico al campo `client_id` del file.

## Editor collegati (ACP)

Valgono solo se l'editor dichiara di offrire file e terminale. I permessi di Talos restano davanti a tutto.
I file di segreti e quelli fuori dal progetto si leggono e scrivono sempre dal disco. Ai comandi nel terminale dell'editor non vengono passate le variabili con chiavi o password impostate solo in Talos.

| Variabile | Predefinito | Effetto |
|---|---|---|
| `TALOS_ACP_EDITOR_FILES` | acceso | `0` legge e scrive sempre sul disco, senza vedere le modifiche non salvate nell'editor. |
| `TALOS_ACP_EDITOR_TERMINAL` | acceso | `0` esegue i comandi in Talos e non nel terminale dell'editor. Con la sandbox attiva e' sempre cosi'. |

## Tetti

Valgono per ogni richiesta, agenti compresi. Al tetto Talos si ferma e lo dice; una nuova richiesta riparte da zero.

| Variabile | Opzione | Effetto |
|---|---|---|
| `TALOS_LIMIT_TURNS` | `--max-turns` | Numero massimo di turni. |
| `TALOS_LIMIT_TOKENS` | `--max-tokens` | Numero massimo di token. |
| `TALOS_LIMIT_COST` | `--max-cost` | Spesa massima in dollari. Con un modello di cui non si conosce il prezzo viene rifiutata. |

Il controllo avviene alla fine di ogni turno, quindi l'ultimo puo' superare di poco il tetto.

Al 70% e all'85% di ogni tetto arriva un avviso, una volta sola per richiesta. Con `talos -p` esce su stderr, anche con `--json`.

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

## Tracce e metriche OpenTelemetry

Spente finche' non le accendi. Contengono tempi, modello, token, spesa e strumenti usati, mai il testo o i percorsi dei file.

| Variabile | Effetto |
|---|---|
| `TALOS_OTEL` | Accende tracce e metriche. |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | Dove inviarle. Predefinito `http://localhost:4318`. |
| `OTEL_EXPORTER_OTLP_TRACES_ENDPOINT` | Indirizzo completo per le tracce, al posto di quello sopra. |
| `OTEL_EXPORTER_OTLP_METRICS_ENDPOINT` | Indirizzo completo per le metriche, al posto di quello sopra. |
| `OTEL_EXPORTER_OTLP_HEADERS` | Intestazioni, come `nome=valore,nome=valore`. |
| `OTEL_EXPORTER_OTLP_TRACES_HEADERS`, `OTEL_EXPORTER_OTLP_METRICS_HEADERS` | Intestazioni in piu' solo per le tracce o solo per le metriche. |
| `OTEL_SERVICE_NAME`, `OTEL_RESOURCE_ATTRIBUTES` | Come si presenta Talos. |

Le metriche partono alla fine di ogni turno, in OTLP/HTTP JSON con temporalita' delta: chi le riceve deve accettarla.

| Metrica | Contenuto |
|---|---|
| `talos.tokens` | Token per tipo, modello e provider. |
| `talos.cost` | Spesa in dollari. `talos.cost.source` dice se e' dichiarata dal provider (`reported`) o stimata dal listino (`estimated`). |
| `talos.turn.duration` | Durata del turno in secondi. |
| `talos.tool.calls` | Chiamate agli strumenti, con l'esito. |
| `talos.errors` | Errori del turno, per tipo. |

## Claude su Amazon Bedrock e Google Vertex

| Variabile | Effetto |
|---|---|
| `TALOS_BEDROCK` | Accende Bedrock. I modelli si scrivono `amazon-bedrock/<modello>`. |
| `AWS_REGION`, `AWS_PROFILE` | Regione e profilo. Le credenziali sono quelle normali di AWS. |
| `AWS_BEARER_TOKEN_BEDROCK` | Chiave di Bedrock, al posto delle credenziali. Da sola accende il servizio. |
| `TALOS_VERTEX` | Accende Vertex. I modelli si scrivono `google-vertex-anthropic/<modello>`. |
| `GOOGLE_VERTEX_PROJECT`, `GOOGLE_VERTEX_LOCATION` | Progetto e regione. |
| `GOOGLE_APPLICATION_CREDENTIALS` | File delle credenziali. Senza, valgono quelle di `gcloud`. |

Gli stessi interruttori accendono anche altri modelli, con le stesse credenziali:

- `google-vertex/<modello>`: Gemini su Vertex, per esempio `google-vertex/gemini-3.5-flash`.
- `amazon-bedrock-chat/<modello>`: i modelli di Bedrock diversi da Claude che rispondono con l'API Chat Completions, per esempio `amazon-bedrock-chat/openai.gpt-oss-120b-1:0`. I GPT chiusi vogliono il profilo: `us.openai.…` o `global.openai.…`. Nova e Llama non offrono questa API. Qui il livello di ragionamento non si manda: AWS non documenta il campo.

## Altri fornitori gia' pronti

Basta la chiave, nell'ambiente oppure salvata da `/providers` o con `talos auth login <servizio>`.

| Servizio | Variabile | I modelli si scrivono |
|---|---|---|
| Kimi | `MOONSHOT_API_KEY` | `moonshotai/<modello>` |
| Groq | `GROQ_API_KEY` | `groq/<modello>` |
| Cerebras | `CEREBRAS_API_KEY` | `cerebras/<modello>` |
| Fireworks AI | `FIREWORKS_API_KEY` | `fireworks-ai/<modello>` |
| Baseten | `BASETEN_API_KEY` | `baseten/<modello>` |
| Vercel AI Gateway | `AI_GATEWAY_API_KEY` | `vercel/<fornitore>/<modello>` |
| Hugging Face | `HF_TOKEN` | `huggingface/<autore>/<modello>` |
| Cloudflare Workers AI | `CLOUDFLARE_API_KEY` e `CLOUDFLARE_ACCOUNT_ID` | `cloudflare-workers-ai/<modello>` |

Hugging Face e Cloudflare usano chiavi che spesso servono ad altro: Talos non li sceglie da solo come primo modello se c'e' un'alternativa.

## Chiave API da un comando

La chiave puo' restare in un gestore di password. Si scrive in `apiKeyCommands` nella configurazione personale (`~/.talos/config.json`), mai in quella di un progetto.

```json
{ "apiKeyCommands": {
  "anthropic": { "command": ["op", "read", "op://Lavoro/Anthropic/chiave"] },
  "openrouter": { "command": ["pass", "show", "openrouter"], "ttlMinutes": 240 }
} }
```

- Talos avvia il programma direttamente, senza shell, dalla cartella personale: variabili, `~` e `|` non vengono interpretati. Vale la prima riga stampata.
- Il comando parte alla prima richiesta e la chiave resta solo in memoria, per `ttlMinutes` (60). Se il servizio la rifiuta, Talos la chiede di nuovo una volta.
- Vince sulla chiave salvata e su quella nell'ambiente. Vale per i servizi con chiave, compresi quelli aggiunti da te; non per Bedrock, Vertex, Azure e per immagini, audio e video.
- Se il comando fallisce si vedono solo il nome del programma e il codice di uscita, mai quello che ha scritto.

## Impostazioni per modello

Si scrivono in `models` nella configurazione personale (`~/.talos/config.json`), una voce per `servizio/modello`. Quella di un progetto non le cambia.

```json
{ "models": {
  "custom-ditta/llm-interno": { "contextWindow": "256k", "maxOutput": 32000, "temperature": 0.2, "efforts": ["low", "high"],
    "params": { "top_p": 0.9 }, "alias": "interno", "price": { "input": 0.4, "output": 1.2 } },
  "amazon-bedrock/anthropic.claude-opus-5-5": { "sendAs": "arn:aws:bedrock:eu-west-1:000000000000:application-inference-profile/esempio" }
} }
```

- `price` e' in dollari per milione di token, anche con `cacheRead` e `cacheWrite`: vale per spesa mostrata, tracce e tetti. Se il servizio dichiara la spesa, vince quella. La spesa mostrata nel terminale segue un cambio dal prossimo avvio.
- `sendAs` e' il nome mandato al servizio. Se un'azienda limita i modelli, devono essere permessi entrambi i nomi.
- `temperature` e `params` valgono solo per i servizi compatibili con OpenAI. `params` non puo' cambiare modello, messaggi, strumenti, instradamento e lunghezza.
- `efforts` dice quali livelli mostrare in `/effort`; ai servizi compatibili arrivano come `reasoning_effort`.

## Regole per OpenRouter

Si scrivono in `openrouter` nella configurazione personale (`~/.talos/config.json`). Quella di un progetto non puo' cambiarle.

```json
{ "openrouter": { "order": ["anthropic", "google-vertex"], "maxPrice": { "input": 3, "output": 15 }, "dataCollection": "deny", "zeroDataRetention": true } }
```

- `order`, `only`, `ignore`: chi provare per primo, gli unici ammessi, chi evitare. `sort`: `price`, `throughput` o `latency`.
- `maxPrice`: dollari per milione di token. Se nessuno sta sotto, la richiesta fallisce.
- `dataCollection: "deny"` esclude chi puo' conservare i dati; `zeroDataRetention: true` ammette solo chi non conserva nulla.
- `allowFallbacks: false`: niente ripiego su altri fornitori. `requireParameters: true`: solo chi accetta tutti i parametri.

Valgono per le risposte dei modelli, non per immagini, audio, video e per il servizio che sceglie il modello in Fusion.
`TALOS_OPENROUTER_PROVIDER` indica un solo fornitore senza ripieghi e vince su `order`; le altre regole restano.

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
| `TALOS_CACHE_WARM` | spento | Con Anthropic e Claude Code tiene viva la cache mentre uno strumento lavora a lungo, con richieste minime a pagamento. Parte solo da 20.000 token in cache e se resta spazio nel tetto. |
| `TALOS_CACHE_REST_USD` | quello di `cacheRestUsd`, altrimenti spento | Con Anthropic e Claude Code tiene viva la cache anche mentre non scrivi, fino a questa spesa in dollari per ogni pausa, calcolata sui prezzi di listino. Finito il tetto torna la compattazione a riposo. Se il prezzo del modello non e' noto non parte. Se la cache scade prima del previsto, l'ultimo rinnovo la riscrive e puo' costare piu' del tetto. |

`TALOS_CACHE_WARM_MAX` dice quante richieste al massimo per ogni attesa: 5 se non lo cambi, 10 il limite.
| `TALOS_MAX_WIDTH` | `auto` | Colonne massime usate dalla chat e dal campo di scrittura, almeno 40. `auto` usa tutto lo schermo. |

## Terminale

| Variabile | Predefinito | Effetto |
|---|---|---|
| `VISUAL`, `EDITOR` | nano o vi | Programma con cui scrivere il messaggio (`/editor`, Ctrl+X Ctrl+E). `VISUAL` viene prima. Per VS Code: `code --wait`. |
| `TALOS_SEND_KEY` | `enter` | Tasto che invia: `enter` (Ctrl+J va a capo) oppure `ctrl-enter` (Invio va a capo; mandano Ctrl+Invio, Ctrl+J e Alt+Invio). |
| `TALOS_NOTIFICATION_METHOD` | `auto` | Come arrivano le notifiche: `auto`, `desktop`, `osc777`, `osc9`, `osc99`. Si cambia anche con `/notification method`. |
| `TALOS_PROGRAM_STATUS` | automatico | Comunica al terminale se Talos lavora, aspetta o ha finito (OSC 7501). Automatico: solo se il terminale dice di supportarlo. `1` lo invia sempre, `0` mai. |

Con `auto` le notifiche restano sul computer dove gira Talos; via SSH, o se li' non si possono mostrare, passano dal terminale quando e' uno di quelli riconosciuti: kitty, Ghostty, WezTerm, foot, iTerm2, Warp.
Via SSH e dentro tmux il terminale spesso non si riconosce: scegli il modo a mano, per esempio `/notification method osc777`. Dentro tmux serve anche `set -g allow-passthrough on`.

Se il terminale mette `OSC7577_TOKEN` nell'ambiente, Talos gli comunica il comando per riaprire la chat dopo un riavvio (OSC 7577). Il codice non viene mai inviato ne' passato ai programmi avviati da Talos. Il comando non viene comunicato se cartelle, sandbox o permessi dipendono da variabili `TALOS_` che il comando non puo' riportare.

Per decidere queste cose su tutti i computer di un'azienda c'e' [un file apposta](regole-aziendali.md).

| Variabile | Predefinito | Effetto |
|---|---|---|
| `TALOS_AUTOMATION_FLOW` | nessuno | Flusso di automazione aziendale dell'applicazione che avvia Talos: aggiunge le sue regole a quelle generali. Se non e' nel file aziendale Talos non parte. |
| `TALOS_BACKEND_ADMIN_TOKEN` | nessuno | Accende gli endpoint aziendali in sola lettura; almeno 32 caratteri. Vedi [integrazioni.md](integrazioni.md). |
| `TALOS_BACKEND_MANAGE_TOKEN` | nessuno | Accende la gestione completa di Talos da un'applicazione con `talos enterprise serve`; almeno 32 caratteri, diverso dal precedente. `talos dashboard` e `Sources` ne creano uno da soli. Vedi [integrazioni.md](integrazioni.md). |
