# Talos in un dev container

Il modello `templates/devcontainer/devcontainer.json` prepara un contenitore con Node 24 e Talos.

1. Copialo in `.devcontainer/devcontainer.json` nel tuo progetto.
2. In VS Code scegli **Dev Containers: Reopen in Container**, oppure usa `devcontainer up --workspace-folder .`
3. Nel terminale del contenitore scrivi `talos` e accedi.

Accesso, impostazioni e chat restano in un volume del progetto, anche se ricrei il contenitore.

Il contenitore separa Talos dal resto del computer, ma non dal progetto ne' dalla rete: cio' che Talos cambia nella cartella del progetto cambia davvero, e i comandi possono collegarsi a internet. Non montare la cartella delle chiavi SSH ne' il socket di Docker.
