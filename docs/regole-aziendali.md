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
| `allowedModels` | Modelli permessi, come `servizio/modello`. `*` vale per qualsiasi testo. |
| `deniedModels` | Modelli vietati, con la stessa forma. Vince su `allowedModels` e non distingue maiuscole. |
| `maxEffort` | Ragionamento massimo: `none`, `minimal`, `low`, `medium`, `high`, `xhigh`, `max`. Con un tetto sotto `high` Talos lo indica anche quando l'utente lascia scegliere al modello. Se il modello non ha un livello così basso usa il suo minimo. |
| `allowedMarketplaces` | Da dove si installano e aggiornano i plugin: `proprietario/repository`, un indirizzo https o una cartella. `*` vale per qualsiasi testo. Vale anche per i repository indicati a mano e per `--plugin-url`. |
| `minimumVersion` | Versione minima di Talos, come `1.2.3`. Con una più vecchia Talos non parte: restano `talos update` e `talos --version`. |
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

`allowedMarketplaces` non ferma i plugin già installati né le cartelle indicate con `--plugin-dir`: per quelli usa `allowManagedModsOnly`.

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

## Registro di Windows

Su Windows le stesse regole si possono distribuire con i criteri di gruppo. Talos legge la chiave `HKLM\SOFTWARE\Policies\GobidGroup\Talos` e, se manca, la stessa sotto `HKCU`.

| Valore | Tipo | Contenuto |
|---|---|---|
| `Settings` | `REG_SZ` | Le regole in JSON, con i campi di questa pagina. |
| `SettingsFile` | `REG_SZ` o `REG_EXPAND_SZ` | Percorso di un file con le regole. Conta solo se manca `Settings`. |

Talos rilegge il registro al massimo una volta al minuto.

### Se ci sono sia il registro sia il file

Valgono entrambi, e dove dicono cose diverse vince la regola più severa.

| Campo | Risultato |
|---|---|
| `permissionModes`, `allowedModels`, `allowedMcpServers` | Passa solo ciò che è permesso da tutti e due. |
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

Se il registro chiede solo regole o hook aziendali, i permessi e gli hook del file indicato da `TALOS_MANAGED_PERMISSIONS` non contano: quel file lo sceglie l'utente, quindi può solo aggiungere divieti.

Se il contenuto del registro è illeggibile, Talos blocca modelli, server MCP e azioni. Se invece non riesce a controllare il registro, chiede conferma per ogni azione.

## Cosa contengono tracce e metriche

Tempi, modello, token, spesa e strumenti usati. Mai il testo delle richieste, delle risposte o dei file.
