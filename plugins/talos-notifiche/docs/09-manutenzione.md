# TN-09 Manutenzione del codice

## 1. Regole generali

Il plugin segue le regole di `AGENTS.md` della radice del repository.

- Non scrivere commenti nel codice. Scrivi le ragioni nel messaggio di commit o nel modulo [TN-05](05-architettura.md).
- Ogni testo per l'utente passa da `tr(italiano, inglese)` di `src/lingua.ts`.
- Ogni testo inglese ha la traduzione spagnola e tedesca in `CATALOGO`.
- Non aggiungere dipendenze a runtime.
- Dopo ogni modifica, fai le prove del modulo [TN-07](07-prove.md).

**ATTENZIONE:** Usa solo sintassi TypeScript cancellabile (`erasableSyntaxOnly`). Talos importa i file `.ts` senza compilarli. Un `enum` o un `namespace` blocca il caricamento del plugin.

## 2. Aggiungere un tema

1. Apri `src/temi.ts`.
2. Aggiungi una riga in `TEMI`. La chiave è il nome del tema di `/theme`.
3. Scrivi i 7 colori: `scena`, `inchiostro`, `banda`, `titolo`, `testo`, `tenue`, `bordo`.
4. Scrivi `/theme` e scegli il nuovo tema.
5. Scrivi `/notifiche prova`.
6. Controlla i colori del riquadro.

## 3. Aggiungere un suono

1. Apri `src/suoni.ts`.
2. Aggiungi un oggetto in `SUONI` con `id`, `nome`, `nomeEn`, `info`, `infoEn`.
3. Per un file WAV esistente, scrivi `sorgente`. Per un suono sintetico, scrivi `marimba`.
4. Apri `src/lingua.ts`.
5. Aggiungi `nomeEn` e `infoEn` in `CATALOGO`, con la traduzione spagnola e tedesca.
6. Fai le prove della logica.

**NOTA:** Non cambiare l'`id` di un suono esistente. Le impostazioni degli utenti usano l'`id`.

## 4. Aggiungere un'animazione

1. Apri `src/impostazioni.ts`.
2. Aggiungi l'id in `ANIMAZIONI`.
3. Apri `src/comando.ts`.
4. Aggiungi il nome in `nomeAnimazione()` con `tr()`.
5. Aggiungi la traduzione in `CATALOGO` di `src/lingua.ts`.
6. Apri `scripts/riquadro.cs`.
7. Aggiungi l'id nella funzione `Valido`.
8. Aggiungi il movimento nella funzione `Avanza`.
9. Aggiungi l'id nella prova "each animation" di `test/riquadro-windows.test.ts`.
10. Fai le prove con riquadri veri.

## 5. Aggiungere o cambiare un testo

1. Scrivi il testo con `tr("testo italiano", "English text")`.
2. Se il testo ha valori, scrivi `{nome}` nel testo e passa i valori come terzo argomento.
3. Apri `src/lingua.ts`.
4. Aggiungi una riga in `CATALOGO`. La chiave è il testo inglese.
5. Scrivi la traduzione spagnola e tedesca. Mantieni gli stessi `{nome}`.
6. Fai le prove della logica. La prova "every English text" trova le traduzioni che mancano.

## 6. Cambiare la parte nativa

**ATTENZIONE:** `riquadro.cs` usa C# 5. Windows PowerShell 5.1 compila solo C# 5. Non usare l'interpolazione `$"..."`, `nameof` o i membri con corpo `=>`.

1. Cambia `scripts/riquadro.cs` o `scripts/popup.ps1`.
2. Fai la procedura del modulo [TN-06](06-guasti.md), paragrafo 3.
3. Scrivi `/notifiche prova`. La parte nativa compila di nuovo `riquadro.dll`.
4. Fai le prove con riquadri veri.

## 7. Cambiare la versione

1. Cambia `version` in `plugin.json`.
2. Cambia `version` in `.talos-plugin/plugin.json`.
3. Cambia `version` in `package.json`.
4. Cambia la versione nella tabella del modulo [TN-00](00-indice.md).
