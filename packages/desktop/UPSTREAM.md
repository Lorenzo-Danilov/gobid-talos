# Origine di questa cartella

Questa cartella è la base dell'app desktop **GobidGroup Talos**: una copia dei file del
repository [zeronsh/zeron](https://github.com/zeronsh/zeron), licenza MIT (vedi `LICENSE`).

- Commit importato: `59afbb46be384c57673d6c3aa258a3f5a2667d44` (2026-12-17)
- Data dell'import: 2026-12-18
- Copiati solo i file tracciati da git (`git archive HEAD`), senza la cartella `.git`.
- Controllo di sicurezza prima dell'import: build script (`apps/zeron/build.rs`,
  `apps/zgx/build.rs`, `crates/engine/build.rs`), `.cargo/config`, script e binari inclusi;
  nessun download o esecuzione sospetta in fase di build.

Sostituisce la precedente base OpenCode desktop (le modifiche al logo GobidGroup di quella base
sono archiviate in `output/backup-branding-opencode-desktop.tgz`).

## Aggiornare da Zeron

La cartella è un fork consapevole: gli aggiornamenti si importano a mano.

```sh
git clone --depth 1 https://github.com/zeronsh/zeron /tmp/zeron-nuovo
cd /tmp/zeron-nuovo && git rev-parse HEAD
# confronta con questa cartella e porta le modifiche volute:
diff -ru --exclude=.git --exclude=target /tmp/zeron-nuovo .
```

Poi aggiorna qui sopra il commit importato e la data.
