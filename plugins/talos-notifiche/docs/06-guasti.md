# TN-06 Isolamento dei guasti

## 1. Procedura generale

1. Scrivi `/notifiche stato`.
2. Leggi la riga "Ultimo evento".
3. Apri il registro `~/.talos/notifiche/eventi.log`.
4. Trova il sintomo nella tabella del paragrafo 2.
5. Fai le azioni nell'ordine scritto.
6. Dopo ogni azione, scrivi `/notifiche prova`.

## 2. Tabella dei guasti

| Sintomo | Causa possibile | Azione |
|---|---|---|
| Il riquadro non appare mai. | Le notifiche sono spente. | Scrivi `/notifiche on`. |
| Il riquadro non appare mai. | Il plugin non è attivo. | Scrivi `/plugins` e controlla lo stato di `talos-notifiche`. Scrivi `/reload-plugins`. |
| Il riquadro non appare mai. | La dll non compila. | Cancella `~/.talos/notifiche/riquadro.dll`. Scrivi `/notifiche prova`. Fai la procedura del paragrafo 3. |
| Il riquadro non appare per le conferme. | Il modo dei permessi è `bypassPermissions`. | Nessuna azione. In questo modo Talos non chiede conferme. |
| Il riquadro non appare per un sotto-agente. | Il plugin ignora `Stop` dei sotto-agenti. | Nessuna azione. Il comportamento è corretto. |
| Alcuni riquadri non appaiono durante molti eventi. | Il limite di 4 riquadri ogni 10 secondi. | Cerca righe `Saltato` nel registro. Nessuna altra azione. |
| Il menu `/notifiche` si chiude senza apparire. | Talos non ha un'interfaccia, oppure `ctx.ui.select` ha ricevuto un formato sbagliato. | Usa Talos nel terminale. Controlla che `scegli()` in `src/comando.ts` passa oggetti `{ label, value }`. |
| Non c'è suono. | Il suono è spento. | Scrivi `/notifiche suono on`. |
| Non c'è suono. | Il file `talos.wav` manca. | Apri `/notifiche suoni` e scegli un suono. |
| Non c'è suono. | Il volume di Windows è a zero. | Controlla il mixer del volume di Windows. |
| Il clic non apre la scheda giusta. | La sessione non ha un nome, oppure il nome della scheda è diverso. | Dai un nome alla sessione in Talos. Controlla il titolo della scheda in Windows Terminal. |
| Il clic non porta avanti la finestra. | Windows blocca il cambio di finestra. | Clicca di nuovo sul riquadro. Se il guasto continua, apri la finestra dalla barra delle applicazioni. |
| I colori sono sbagliati. | Il tema non è nella lista di `src/temi.ts`. | Aggiungi il tema. Vai al modulo [TN-09](09-manutenzione.md), paragrafo 2. |
| I testi sono in una lingua sbagliata. | Il campo `lingua` di `onboarding.json` è diverso. | Scrivi `/language` in Talos e scegli la lingua. |
| Due riquadri per lo stesso evento. | Hook personali della versione 1 sono ancora attivi. | Controlla `~/.talos/hooks.json`. Disattiva gli hook che avviano `notifica.ps1`. Riavvia le sessioni di Talos. |

## 3. Controllo della parte nativa

**ATTENZIONE:** Esegui questo comando in una finestra PowerShell separata. Non eseguirlo dentro Talos.

1. Apri Windows PowerShell 5.1.
2. Vai nella cartella del plugin.
3. Scrivi il comando:

```powershell
Add-Type -Path .\scripts\riquadro.cs -ReferencedAssemblies System.Windows.Forms, System.Drawing, UIAutomationClient, UIAutomationTypes, WindowsBase
```

4. Se il comando scrive un errore di compilazione, copia l'errore completo nella segnalazione.
5. Se il comando non scrive niente, la parte nativa compila. Cerca la causa in Talos o nelle impostazioni.

## 4. Dati per una segnalazione

Dai queste informazioni:

1. La versione di Talos (`talos --version`).
2. La versione di Windows.
3. Il risultato di `/notifiche stato`.
4. Le ultime 20 righe di `eventi.log`.

**AVVERTENZA:** Prima di inviare il registro, controlla le righe. Il registro contiene gli id delle sessioni e i nomi degli strumenti.
