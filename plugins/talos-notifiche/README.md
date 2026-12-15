# talos-notifiche

Plugin di GobidGroup Talos per Windows.
Il plugin mostra un riquadro sul desktop quando Talos ha finito, chiede una conferma o fa una domanda.

- Il riquadro copia la schermata iniziale di Talos e segue il tema di `/theme`.
- Il riquadro non prende la tastiera.
- Un clic apre la scheda della sessione in Windows Terminal.
- L'utente sceglie il suono, la durata e l'animazione con `/notifiche`.
- I testi seguono la lingua di Talos: italiano, inglese, spagnolo, tedesco.

## Installazione rapida

1. Apri Talos nel terminale.
2. Scrivi `/plugins install <percorso di plugins/talos-notifiche>`.
3. Scrivi `/reload-plugins`.
4. Scrivi `/notifiche prova`.

## Comando

```text
/notifiche                 menu delle impostazioni
/notifiche stato | prova | suoni | aiuto
/notifiche on | off
/notifiche suono on | off
/notifiche durata N        secondi sullo schermo (2-60)
/notifiche animazione X    destra | basso | dissolvenza | nessuna
```

## Documentazione

La documentazione completa è nella cartella [docs](docs/00-indice.md).
I moduli sono scritti in italiano, secondo le regole STE.

| Codice | Titolo |
|---|---|
| [TN-01](docs/01-descrizione.md) | Descrizione e funzionamento |
| [TN-02](docs/02-installazione.md) | Installazione e rimozione |
| [TN-03](docs/03-uso.md) | Uso del comando /notifiche |
| [TN-04](docs/04-configurazione.md) | Impostazioni e file dei dati |
| [TN-05](docs/05-architettura.md) | Architettura del codice |
| [TN-06](docs/06-guasti.md) | Isolamento dei guasti |
| [TN-07](docs/07-prove.md) | Prove del plugin |
| [TN-08](docs/08-sicurezza.md) | Sicurezza |
| [TN-09](docs/09-manutenzione.md) | Manutenzione del codice |

## Prove

```bash
bun test ./test/plugin-notifiche.test.ts
cd plugins/talos-notifiche && bun test ./test
```
