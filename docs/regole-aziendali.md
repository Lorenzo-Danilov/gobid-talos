# Regole aziendali

Un amministratore può decidere cosa Talos può fare su un computer. Le regole stanno in un file che l'utente e il progetto non possono scavalcare.

| Sistema | File |
|---|---|
| Linux | `/etc/talos/managed.json` |
| macOS | `/Library/Application Support/Talos/managed.json` |
| Windows | `C:\ProgramData\Talos\managed.json` |

Il file deve essere scrivibile solo dagli amministratori. Se manca, Talos legge quello indicato da `TALOS_MANAGED_PERMISSIONS`, che però l'utente può cambiare: per un vero vincolo usa il file di sistema.

Se il file è rotto o un campo ha un valore sbagliato, Talos non parte e spiega quale campo controllare.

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
| `allowedMcpServers` | Server MCP permessi: il nome, oppure un oggetto con `name`, `url` o `command`. Se ne scrivi più d'uno devono valere tutti. `command` è l'elenco esatto di programma e argomenti. |
| `permissions` | Regole `allow`, `ask` e `deny`, con la stessa forma di quelle dell'utente. |
| `allowManagedPermissionRulesOnly` | `true`: valgono solo le regole di questo file. |
| `hooks` | Hook sempre attivi, che l'utente non può modificare. |
| `allowManagedHooksOnly` | `true`: funzionano solo gli hook di questo file. |
| `sandbox` | Vedi sotto. |
| `limits` | Tetti per ogni richiesta: `turns`, `tokens`, `costUsd`. Vale il più basso fra questo e quello scelto dall'utente. |
| `network` | Certificati: `caFile`, `systemCa`, `clientCert`, `clientKey`, `clientCertHosts`. |
| `telemetryEndpoint` | Indirizzo a cui inviare tracce e metriche OpenTelemetry. Le attiva per tutti. |

### Sandbox

Le regole possono solo stringere quelle dell'utente, mai allargarle, tranne `allowedDomains` che sostituisce l'elenco dei siti.

| Campo | Effetto |
|---|---|
| `enabled` | `true`: sempre accesa, nessun comando può uscirne. |
| `network` | `false`: niente rete. |
| `protectCredentials` | `true`: le credenziali restano nascoste ai comandi. |
| `allowedDomains` | Siti raggiungibili. |
| `allowedPorts`, `allowPrivateNetwork` | Porte e rete interna. Contano solo insieme ad `allowedDomains`. |
| `denyReadPaths` | Percorsi che i comandi non possono leggere, in aggiunta a quelli dell'utente. |

## Cosa contengono tracce e metriche

Tempi, modello, token, spesa e strumenti usati. Mai il testo delle richieste, delle risposte o dei file.
