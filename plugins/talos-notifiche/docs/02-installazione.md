# TN-02 Installazione e rimozione

## 1. Requisiti

| Requisito | Valore |
|---|---|
| Sistema | Windows 10 o Windows 11 |
| Talos | 0.1.22 o successivo |
| PowerShell | Windows PowerShell 5.1 (presente in Windows) |
| .NET Framework | 4.x (presente in Windows) |
| Git per Windows | Facoltativo. Serve solo per i 4 suoni di Git. |

Il plugin non ha dipendenze npm a runtime.
Talos importa i file `.ts` direttamente. Non serve una build.

## 2. Installazione

**NOTA:** La prima notifica compila `riquadro.cs` in `riquadro.dll`. Questa operazione dura circa 2 secondi.

1. Apri Talos nel terminale.
2. Scrivi `/plugins install <percorso>`. Usa il percorso della cartella `plugins/talos-notifiche`.
3. Scrivi `/reload-plugins`.
4. Scrivi `/notifiche prova`.

## 3. Verifica dopo l'installazione

1. Guarda in basso a destra sullo schermo.
2. Controlla che appare il riquadro con il titolo "Talos ha finito".
3. Controlla che il riquadro sparisce dopo 8 secondi.
4. Scrivi `/notifiche stato`.
5. Controlla che la riga "Notifiche" dice "accese".

Se il riquadro non appare, vai al modulo [TN-06](06-guasti.md).

## 4. Aggiornamento

1. Sostituisci i file nella cartella del plugin.
2. Scrivi `/reload-plugins`.
3. Scrivi `/notifiche prova`.

**NOTA:** Se `scripts/riquadro.cs` è più nuovo di `riquadro.dll`, la parte nativa compila di nuovo la dll.

## 5. Rimozione

**AVVERTENZA:** Il passo 3 cancella le impostazioni, i suoni copiati e il registro. Non puoi annullare questo passo.

1. Scrivi `/notifiche off`.
2. Scrivi `/plugins` e rimuovi `talos-notifiche` dalla lista.
3. Se non vuoi più i dati, cancella la cartella `~/.talos/notifiche`.

**ATTENZIONE:** Se una sessione di Talos usa ancora il plugin, la rimozione può fallire. Chiudi le altre sessioni, poi rimuovi il plugin.
