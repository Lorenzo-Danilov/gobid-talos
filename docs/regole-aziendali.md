# Regole aziendali

Un amministratore può decidere cosa Talos può fare su un computer. Le regole stanno in un file che l'utente e il progetto non possono scavalcare.

| Sistema | File |
|---|---|
| Linux | `/etc/talos/managed.json` |
| macOS | `/Library/Application Support/Talos/managed.json` |
| Windows | `C:\ProgramData\Talos\managed.json` |

Il file deve essere scrivibile solo dagli amministratori. Se manca, Talos legge quello indicato da `TALOS_MANAGED_PERMISSIONS`, che però l'utente può cambiare: per un vero vincolo usa il file di sistema.

Se il file è rotto o un campo ha un valore sbagliato, Talos non parte e spiega quale campo controllare.

### Regole in più file

Accanto al file di sistema ci può essere una cartella `managed.d`, per esempio `/etc/talos/managed.d`. Talos legge tutti i file `.json` che contiene, in ordine di nome, e li unisce al file principale: dove dicono cose diverse vince la regola più severa, come nella tabella in fondo. Per certificati e `telemetryEndpoint` vince il primo file. La cartella basta anche da sola e, se contiene regole, `TALOS_MANAGED_PERMISSIONS` non conta. Un file rotto ferma Talos come quello principale.

## Esempio

```json
{
  "permissionModes": ["acceptEdits"],
  "allowedModels": ["anthropic/*", "amazon-bedrock/*"],
  "allowedMcpServers": ["github", { "url": "https://mcp.example.com/*" }],
  "permissions": { "deny": ["Read(./.env)"] },
  "sandbox": { "enabled": true, "allowedDomains": ["registry.npmjs.org"] },
  "limits": { "costUsd": 5 },
  "network": { "systemCa": true },
  "telemetryEndpoint": "https://otel.example.com"
}
```

Per avere suggerimenti e controlli nell'editor salva lo schema accanto al file con `talos schema managed > managed.schema.json` e aggiungi `"$schema": "./managed.schema.json"` come prima voce. Vale anche per le impostazioni personali: `talos schema config` e `talos schema permissions`. Gli stessi schemi sono nella cartella `schemas` del pacchetto.

## Campi

Tutti facoltativi: quello che non scrivi resta libero.

| Campo | Effetto |
|---|---|
| `permissionModes` | Modalità permesse fra `acceptEdits`, `auto`, `dontAsk` e `bypassPermissions`. `normal` e `plan` sono sempre permesse. |
| `defaultPermissionMode` | Modalità con cui si apre Talos se l'utente non ne ha scelta una. Se `permissionModes` non la permette vale `normal`. |
| `allowedProviders` | Servizi di modelli permessi, come `anthropic`. `*` vale per qualsiasi testo. Si somma a `allowedModels`: un modello deve passare entrambi. Anche `fusion` va scritto, se serve. |
| `allowedModels` | Modelli permessi, come `servizio/modello`. `*` vale per qualsiasi testo. |
| `deniedModels` | Modelli vietati, con la stessa forma. Vince su `allowedModels` e non distingue maiuscole. |
| `maxEffort` | Ragionamento massimo: `none`, `minimal`, `low`, `medium`, `high`, `xhigh`, `max`. Con un tetto sotto `high` Talos lo indica anche quando l'utente lascia scegliere al modello. Se il modello non ha un livello così basso usa il suo minimo. |
| `allowedMarketplaces` | Da dove si installano e aggiornano i plugin: `proprietario/repository`, un indirizzo https o una cartella. `*` vale per qualsiasi testo. Vale anche per i repository indicati a mano e per `--plugin-url`. |
| `minimumVersion` | Versione minima di Talos, come `1.2.3`. Con una più vecchia Talos non parte: restano `talos update` e `talos --version`. |
| `maximumVersion` | Versione massima di Talos. Con una più recente Talos non parte, e gli aggiornamenti oltre questa non vengono proposti. |
| `deniedMarketplaces` | Da dove non si possono prendere plugin, con la stessa forma di `allowedMarketplaces`. Vince sui permessi. Ferma anche i plugin già installati da lì. |
| `defaultModel` | Modello iniziale, come `servizio/modello`, se l'utente non ne ha scelto uno. Se le regole non lo permettono non conta. |
| `instructions` | Istruzioni aziendali, al massimo 20000 caratteri. Valgono subito, senza approvazione, e l'utente le legge in `/enterprise`. |
| `pluginFolders` | Cartelle assolute di plugin attivi per tutti. L'utente non può spegnerli. Vanno rese scrivibili solo all'amministratore. |
| `companyOnly` | Elenco fra `skills`, `agents`, `hooks`, `mcp` e `plugins`: di questi tipi valgono solo quelli dell'azienda, cioè da `pluginFolders`, `remoteSkills`, `hooks` e `mcpServers`. Gli agenti di Talos restano. `mcp` esclude anche i server dentro i plugin e `hooks` anche gli hook dei plugin: scrivili nei campi di questo file. Un plugin con codice proprio può aggiungere altro: per escluderlo serve `plugins`. |
| `allowedHookDomains` | Siti a cui gli hook `http` possono scrivere. `*.esempio.it` vale per i sottodomini. Vale anche per gli hook aziendali. |
| `disableBackgroundAgents` | `true`: gli agenti non restano in background, Talos aspetta che finiscano. |
| `disableSessionPlugins` | `true`: niente `--plugin-dir` e `--plugin-url`. |
| `deniedMcpServers` | Server MCP vietati, con la stessa forma di `allowedMcpServers`. Vince sui permessi. |
| `mcpServers` | Server MCP forniti a tutti, scritti come in `mcp.json`. Non passano da `allowedMcpServers` e vincono su un server dell'utente con lo stesso nome. Non scrivere password: il file è leggibile da tutti. |
| `allowedMcpServers` | Server MCP permessi: il nome, oppure un oggetto con `name`, `url` o `command`. Se ne scrivi più d'uno devono valere tutti. `command` è l'elenco esatto di programma e argomenti. |
| `permissions` | Regole `allow`, `ask` e `deny`, con la stessa forma di quelle dell'utente. |
| `autoReview` | Regole a parole per chi valuta le azioni in modalità `auto`: `block` rifiuta sempre, `ask` chiede sempre conferma, `context` spiega l'ambiente. Possono solo stringere e si sommano a quelle dell'utente, che le scrive nello stesso modo in `config.json`. Le riconosce un modello: per un divieto certo usa `permissions`. |
| `remoteInstructions`, `remoteSkills` | Indirizzi https di istruzioni e di skill (un file `SKILL.md` ciascuno), al massimo 10 per tipo. Contano solo dopo che l'utente ha visto il testo e l'impronta e li ha approvati in `/instructions`; se il testo cambia resta quello approvato finché non conferma il nuovo. Indirizzi di rete interna e rimandi sono rifiutati. |
| `allowManagedPermissionRulesOnly` | `true`: valgono solo le regole di questo file. |
| `hooks` | Hook sempre attivi, che l'utente non può modificare. |
| `allowManagedHooksOnly` | `true`: funzionano solo gli hook di questo file. |
| `sandbox` | Vedi sotto. |
| `limits` | Tetti per ogni richiesta: `turns`, `tokens`, `costUsd`. Vale il più basso fra questo e quello scelto dall'utente. |
| `network` | Certificati: `caFile`, `systemCa`, `clientCert`, `clientKey`, `clientCertHosts`. |
| `telemetryEndpoint` | Indirizzo a cui inviare tracce e metriche OpenTelemetry. Le attiva per tutti. |
| `prependPlugins`, `appendPlugins` | Nomi dei plugin scelti dall'azienda: i loro mod si caricano prima o dopo quelli dell'utente. Al massimo 128 per elenco, e un plugin può stare in uno solo dei due. Non li installano. Se ci sono regole aziendali, gli stessi elenchi in `config.json` non contano. Un nome scritto come `nome@catalogo` vale solo per il plugin preso da quel catalogo; senza catalogo vale per qualsiasi plugin installato con quel nome. Un plugin aperto con `--plugin-dir` non conta mai come aziendale: per una cartella usa `pluginFolders`. |
| `allowManagedModsOnly` | `true`: funzionano solo i mod dei plugin in `prependPlugins` o `appendPlugins`. I mod sono i moduli JavaScript con cui un plugin cambia Talos. |
| `automationFlows` | Regole in più per ogni applicazione che usa Talos. Vedi [Flussi di automazione](#flussi-di-automazione). |
| `pluginConfigs` | Opzioni dei plugin, per nome: `{ "nome": { "options": { "voce": "valore" } } }`. Sono valori di partenza: se l'utente ne ha già scelto uno per quel plugin, resta il suo. |

`allowedMarketplaces` non ferma i plugin già installati né le cartelle indicate con `--plugin-dir`. `allowManagedModsOnly` ne ferma i mod, ma skill, comandi, agenti, hook e server MCP di quei plugin restano attivi: per hook e server MCP usa `allowManagedHooksOnly` e `allowedMcpServers`.

### Sandbox

Le regole possono solo stringere quelle dell'utente, mai allargarle, tranne `allowedDomains` che sostituisce l'elenco dei siti.

| Campo | Effetto |
|---|---|
| `enabled` | `true`: sempre accesa, nessun comando può uscirne. |
| `network` | `false`: niente rete. |
| `protectCredentials` | `true`: le credenziali restano nascoste ai comandi. |
| `allowedDomains` | Siti raggiungibili. |
| `deniedDomains` | Siti vietati, sottodomini compresi, in aggiunta a quelli dell'utente. Vincono su `allowedDomains`. |
| `allowedPorts`, `allowPrivateNetwork` | Porte e rete interna. Contano solo insieme ad `allowedDomains`. |
| `denyReadPaths` | Percorsi che i comandi non possono leggere, in aggiunta a quelli dell'utente. |

### Flussi di automazione

Quando Talos lavora dentro un'applicazione, ogni applicazione può avere le sue regole. Si scrivono in `automationFlows`, una voce per flusso:

```json
{
  "allowedModels": ["anthropic/*"],
  "limits": { "costUsd": 5 },
  "automationFlows": {
    "schede-beni": {
      "description": "Scrive le schede dei beni",
      "permissionModes": ["dontAsk"],
      "limits": { "costUsd": 0.5, "turns": 20 },
      "permissions": { "allow": ["Read"], "deny": ["Bash", "Write"] }
    }
  }
}
```

Il nome usa lettere minuscole, numeri e trattini, al massimo 64 caratteri. Ogni flusso accetta `description` e questi campi, con lo stesso significato di sopra: `permissionModes`, `allowedProviders`, `allowedModels`, `deniedModels`, `maxEffort`, `minimumVersion`, `maximumVersion`, `allowedMcpServers`, `deniedMcpServers`, `permissions`, `allowManagedPermissionRulesOnly`, `autoReview`, `hooks`, `allowManagedHooksOnly`, `sandbox`, `limits`. Un campo diverso ferma Talos.

Le regole del flusso si sommano a quelle generali e vince la più severa: un flusso non toglie mai un divieto né alza un tetto. Le sue regole `allow` evitano la conferma solo in quel flusso, e i divieti vincono comunque.

L'applicazione dichiara il suo flusso così:

| Come usa Talos | Dove si scrive il flusso |
|---|---|
| Comando, RPC, backend | Variabile `TALOS_AUTOMATION_FLOW=schede-beni` |
| Script Python, JavaScript e TypeScript | `automation_flow="schede-beni"` in Python, `automationFlow: "schede-beni"` in JavaScript, vedi [integrazioni.md](integrazioni.md) |
| SDK | `bootstrap({ automationFlow: "schede-beni" })` |
| ACP, per tutte le sessioni | La stessa variabile, quando si avvia `talos` |
| ACP, per una sessione | `"_meta": { "vascend.it/automationFlow": "schede-beni" }` in `session/new`, `session/load`, `session/resume` e `session/fork` |

Se il flusso non esiste, Talos non parte. Se è già impostato con la variabile, SDK e ACP non possono cambiarlo. Quando si riapre una sessione il flusso va indicato di nuovo.

È l'applicazione a dichiarare il flusso: se non lo fa valgono solo le regole generali. Metti lì i divieti che devono valere sempre.

## Registro di Windows

Su Windows le stesse regole si possono distribuire con i criteri di gruppo. Talos legge la chiave `HKLM\SOFTWARE\Policies\Danilov\Talos` e, se manca, la stessa sotto `HKCU`. Legge ancora anche la vecchia chiave `Policies\GobidGroup\Talos`.

| Valore | Tipo | Contenuto |
|---|---|---|
| `Settings` | `REG_SZ` | Le regole in JSON, con i campi di questa pagina. |
| `SettingsFile` | `REG_SZ` o `REG_EXPAND_SZ` | Percorso di un file con le regole. Conta solo se manca `Settings`. |

Talos rilegge il registro al massimo una volta al minuto.

### Talos dentro WSL

Dentro WSL valgono insieme le regole di Linux (`/etc/talos`), il registro di Windows e `C:\ProgramData\Talos\managed.json` con la sua cartella `managed.d`. Il registro viene riletto al massimo una volta all'ora.

Se Windows non risponde valgono le ultime regole lette dal registro, e `talos enterprise show` lo dice. Se il registro non è mai stato letto Talos parte senza quelle regole e avvisa: per un divieto certo scrivile anche in `/etc/talos/managed.json`. La copia sta in `~/.talos/windows-policy.json`, che l'utente può modificare.

### Se ci sono sia il registro sia il file

Valgono entrambi, e dove dicono cose diverse vince la regola più severa.

| Campo | Risultato |
|---|---|
| `permissionModes`, `allowedModels`, `allowedMcpServers` | Passa solo ciò che è permesso da tutti e due. |
| `allowedProviders` | Passa solo ciò che è permesso da tutti e due. |
| `defaultPermissionMode` | La più prudente. |
| `deniedMcpServers`, `deniedMarketplaces` | I divieti si sommano. |
| `mcpServers` | Si sommano; con lo stesso nome vince il registro. |
| `allowedHookDomains` | Passa solo ciò che è permesso da tutti e due. |
| `companyOnly`, `pluginFolders`, `instructions` | Si sommano. |
| `defaultModel` | Vince il registro. |
| `disableBackgroundAgents`, `disableSessionPlugins` | Attivo se lo chiede uno dei due. |
| `maximumVersion` | La versione più bassa. |
| `deniedModels`, `autoReview` | I divieti si sommano. |
| `remoteInstructions`, `remoteSkills` | Gli indirizzi si sommano. |
| `allowedMarketplaces` | Passa solo ciò che è permesso da tutti e due. |
| `limits`, `maxEffort` | Il tetto più basso. |
| `minimumVersion` | La versione più alta. |
| `sandbox` | Accesa se la chiede uno dei due; siti e porte in comune; percorsi vietati sommati. |
| `permissions` | I divieti si sommano e vincono sui permessi. |
| `hooks` | Funzionano quelli di entrambi. |
| `allowManagedPermissionRulesOnly`, `allowManagedHooksOnly` | Attivi se lo chiede uno dei due. |
| `network` | `systemCa` e `clientCertHosts` si restringono. Per i certificati, che non hanno un valore più severo, vince il registro. |
| `telemetryEndpoint` | Vince il registro. |
| `prependPlugins`, `appendPlugins`, `pluginConfigs` | Ogni campo scritto nel registro sostituisce quello di `managed.json`. Quelli in `managed.d` si aggiungono. |
| `allowManagedModsOnly` | Attivo se lo chiede uno dei due. |
| `automationFlows` | I flussi si sommano. Se due hanno lo stesso nome si uniscono con le regole di questa tabella. |

Se il registro chiede solo regole o hook aziendali, i permessi e gli hook del file indicato da `TALOS_MANAGED_PERMISSIONS` non contano: quel file lo sceglie l'utente, quindi può solo aggiungere divieti. Per lo stesso motivo, se c'è il registro, di quel file non contano `mcpServers`, `pluginFolders`, `instructions` e `defaultModel`.

Se il contenuto del registro è illeggibile, Talos blocca modelli, server MCP e azioni. Se invece non riesce a controllare il registro, chiede conferma per ogni azione.

## Cambiare le regole da un'applicazione

Un'applicazione aziendale puo' leggere e cambiare `managed.json` con `company.read` e `company.set`, se `talos enterprise serve` gira con un account che puo' scrivere quel file. Ogni modifica viene controllata prima di essere salvata. Le regole nel registro di Windows si cambiano solo da li'. Vedi [integrazioni.md](integrazioni.md).

## Cosa contengono tracce e metriche

Tempi, modello, token, spesa e strumenti usati. Mai il testo delle richieste, delle risposte o dei file.
