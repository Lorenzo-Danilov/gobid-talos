# Test E2E - Piattaforma GobidGroup

Harness end-to-end per i flussi **web<->backend** e **desktop cowork**.
Zero-dipendenze (fetch + WebSocket nativi), esegue su `bun test`.

## Cosa coprono

- `web-backend.e2e.test.ts`: auth (register/login/me), CRUD conversations,
  invio messaggi sincrono, streaming AgentEvent via WebSocket.
- `desktop-cowork.e2e.test.ts`: sessioni cowork (1:1 con Session engine),
  sync append-only multi-finestra, engine bridge.
- `cross-session-continuity.e2e.test.ts`: una sessione nuova ricostruisce il
  working set tecnico (piano, visione, memoria di stanza, asset) tramite
  MemoryPacket.
- `qa-suite-pipeline.e2e.test.ts`: requisiti -> concilio -> revisione
  dell'obiettivo; riapre solo sui requisiti MUST scoperti.

Gli ultimi due usano solo moduli in-process e girano sempre, anche senza
`E2E=1`.

## Gate di esecuzione

I test richiedono il backend (ramo `talos-backend-core`) e il modulo cowork
(ramo `desktop-cowork`) montati nel repo: l'integrazione la esegue
l'Imperatore al merge. Finche' non sono presenti, i test si **saltano**.

Abilitazione:

```sh
E2E=1 bun test test/e2e
```

Variabili:

- `E2E=1` abilita i test E2E.
- `TALOS_BACKEND_MODEL=mock` usa il provider mock (nessuna chiamata reale).
- `TALOS_BACKEND_JWT_SECRET` segreto JWT per il backend di test.

## Struttura

```
test/e2e/
  helpers/
    backend.ts      avvio/arresto backend + health wait
    cowork.ts       moduli cowork per i test desktop
    rest-client.ts  client REST tipizzato (contratti backend)
    ws-client.ts    client WebSocket (AgentEvent streaming)
    util.ts         email univoche, gate skip
  web-backend.e2e.test.ts
  desktop-cowork.e2e.test.ts
  cross-session-continuity.e2e.test.ts
  qa-suite-pipeline.e2e.test.ts
```
