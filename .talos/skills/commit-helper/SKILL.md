---
name: commit-helper
description: Prepara un commit in conventional commits a partire dalle modifiche staged
allowed-tools: [bash, read_file]
---
# Commit helper

1. Esegui `git diff --staged` per leggere le modifiche.
2. Riassumile in un titolo conventional commits (feat/fix/refactor/docs/test/chore).
3. Proponi il messaggio completo. Non committare senza conferma dell'utente.
