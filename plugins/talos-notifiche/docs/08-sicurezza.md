# TN-08 Sicurezza

## 1. Riepilogo

| Controllo | Risultato |
|---|---|
| Accesso alla rete | Il plugin non usa la rete. Non c'è `fetch`, `http`, socket o download. |
| Codice scaricato o generato | Il plugin non esegue codice scaricato. Non usa `eval`, `new Function` o `Invoke-Expression`. |
| Processi avviati | Solo `powershell.exe` di Windows, con un percorso fisso: `%SystemRoot%\System32\WindowsPowerShell\v1.0`. |
| Scrittura su disco | Solo nella cartella dei dati `~/.talos/notifiche`. |
| Lettura di file di Talos | Solo `config.json`, `onboarding.json` e la riga `meta` dei transcript. |
| Registro di Windows | Solo lettura di `AppsUseLightTheme` (modo chiaro o scuro). |
| Dipendenze a runtime | Nessuna. Solo API native di Node e di Windows. |
| Hook e server MCP | Nessuno. |

## 2. Testo degli eventi

Il testo degli eventi viene da Talos e dal modello. Il plugin tratta questo testo come dato non sicuro.

- `src/riquadro.ts` mette i dati in JSON e codifica il JSON in base64.
- `popup.ps1` riceve il base64 come un solo argomento `-J`. Il testo non entra mai in una riga di comando PowerShell.
- `popup.ps1` decodifica il JSON con `ConvertFrom-Json`. Il testo resta un valore.
- Il suono di anteprima usa la variabile d'ambiente `TALOS_WAV`. Il percorso non entra nel comando.
- Il plugin taglia il testo del riquadro a 180 caratteri.

La prova "hostile event texts" invia 18 eventi con testi di attacco. La prova controlla che nessun comando viene eseguito.

## 3. Percorsi

- `nomeSessione()` accetta solo id con lettere, numeri, `_` e `-`. Un id con `../` o `/` restituisce un nome vuoto.
- `impostazioni.json` accetta solo valori di una lista fissa per `entrata` e `uscita`.
- `riquadro.cs` controlla di nuovo i valori delle animazioni. Un valore non valido diventa `destra`.

## 4. Registro

Il registro `eventi.log` non contiene il testo dei messaggi, delle domande o dei comandi.
Il registro contiene: data, tipo di evento, id della sessione, nome dello strumento, modo dei permessi.
Quando il registro supera circa 200 KB, il plugin tiene solo le ultime 200 righe.

## 5. Azioni sul desktop

| Azione | Quando | Limite |
|---|---|---|
| Finestra sempre in primo piano | Quando il riquadro è visibile | Il riquadro non prende la tastiera. |
| Tasto Alt simulato | Solo dopo un clic dell'utente sul riquadro, se Windows blocca il cambio di finestra | Un tocco: premuto e rilasciato. |
| Scelta di una scheda in Windows Terminal | Solo dopo un clic dell'utente | Solo nella finestra del terminale di Talos. |

## 6. Limite dei riquadri

Il plugin apre al massimo 4 riquadri ogni 10 secondi.
Una serie di eventi, per esempio da un ciclo del modello, non può riempire lo schermo.
