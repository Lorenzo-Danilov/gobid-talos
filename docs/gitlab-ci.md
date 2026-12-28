# Talos in GitLab CI

Il modello `templates/gitlab-ci.yml` avvia Talos a ogni merge request e conserva la risposta in `talos-result.md`.

1. Copia il file nel tuo repository, per esempio in `ci/talos.yml`.
2. In **Settings > CI/CD > Variables** aggiungi la chiave del servizio, per esempio `ANTHROPIC_API_KEY`, come variabile **masked**.
3. Nel tuo `.gitlab-ci.yml` scrivi:

```yaml
include:
  - local: ci/talos.yml
    inputs:
      model: anthropic/claude-sonnet-5-5
      prompt: Controlla le modifiche di questa merge request rispetto a origin/$CI_MERGE_REQUEST_TARGET_BRANCH_NAME e segnala i problemi reali
      max-cost: "2"
```

| Opzione | Predefinito | Effetto |
|---|---|---|
| `prompt` | obbligatoria | Cosa deve fare Talos. |
| `model` | obbligatoria | Modello, come `servizio/modello`. |
| `permission-mode` | `normal` | Quanto puo' fare da solo. Cio' che chiederebbe una conferma viene rifiutato. |
| `max-turns`, `max-cost` | nessun tetto | Quando fermarsi. La spesa e' in dollari. |
| `version` | `latest` | Versione di Talos presa da npm. |
| `stage` | `test` | Fase della pipeline. |

Talos legge il codice e risponde nel log: non pubblica commenti sulla merge request.

Il testo di una merge request puo' contenere istruzioni scritte per ingannare il modello. Con quelle di sconosciuti tieni `normal` e non dare alla pipeline variabili che non servono.
