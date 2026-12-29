# Talos nelle azioni di GitHub

`action.yml` esegue Talos dentro un workflow: gli dai una richiesta, lui lavora sul repository e restituisce la risposta.

```yaml
name: Controllo delle pull request

on: pull_request

permissions:
  contents: read
  pull-requests: read

jobs:
  talos:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 0
      - id: talos
        uses: VascendTechnologies/vascend-talos@Production
        env:
          ANTHROPIC_API_KEY: ${{ secrets.ANTHROPIC_API_KEY }}
        with:
          prompt: Leggi le modifiche rispetto a origin/${{ github.base_ref }} e segnala solo gli errori veri.
          model: anthropic/<modello>
          max-cost: 1
```

La risposta finisce nel riepilogo del workflow e in `steps.talos.outputs.result`, da usare nei passi successivi.

## Opzioni

| Opzione | Predefinito | Effetto |
|---|---|---|
| `prompt` | obbligatoria | Cosa deve fare Talos. |
| `model` | obbligatoria | Modello, come `servizio/modello`. |
| `permission-mode` | `normal` | Quanto può fare da solo. |
| `max-turns`, `max-tokens`, `max-cost` | nessun tetto | Quando fermarsi, agenti compresi. La spesa è in dollari. |
| `working-directory` | il repository | Cartella in cui lavora. |
| `version` | quella dell'azione | Versione di Talos presa da npm. |

La chiave del servizio si passa con `env` da un segreto del repository: `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `MISTRAL_API_KEY` e così via.

## Permessi

In un workflow nessuno può rispondere alle domande, quindi ciò che chiederebbe una conferma viene rifiutato.

- `normal` va bene per leggere, spiegare e controllare.
- `acceptEdits` lascia modificare i file, tranne quelli delicati come `.npmrc` e `.git`.
- `bypassPermissions` permette tutto, comandi compresi.

Il testo di una pull request può contenere istruzioni scritte da altri per ingannare il modello. Con le pull request di sconosciuti tieni `normal`, dai al workflow solo permessi di lettura e non usare `pull_request_target`.

Se Talos fallisce o supera un tetto, il passo fallisce.
