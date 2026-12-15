# TN-04 Impostazioni e file dei dati

## 1. Cartella dei dati

Il plugin scrive solo nella cartella dei dati: `~/.talos/notifiche`.
Il plugin non scrive nella cartella del plugin.

| File | Contenuto | Chi lo scrive |
|---|---|---|
| `impostazioni.json` | Scelte dell'utente | `src/impostazioni.ts` |
| `talos.wav` | Copia del suono in uso | `src/suoni.ts` |
| `suoni/` | Un file WAV per ogni suono disponibile | `src/suoni.ts` |
| `eventi.log` | Registro degli eventi, al massimo circa 200 KB | `src/riquadro.ts` |
| `riquadro.dll` | Parte nativa compilata | `scripts/popup.ps1` |

**AVVERTENZA:** Non copiare `eventi.log` fuori dal computer senza controllarlo. Il registro contiene gli id delle sessioni e i nomi degli strumenti.

## 2. File impostazioni.json

| Campo | Tipo | Valori validi | Valore predefinito |
|---|---|---|---|
| `attive` | booleano | `true`, `false` | `true` |
| `suono` | booleano | `true`, `false` | `true` |
| `secondi` | intero | da 2 a 60 | 8 |
| `entrata` | testo | `destra`, `basso`, `dissolvenza`, `nessuna` | `destra` |
| `uscita` | testo | `destra`, `basso`, `dissolvenza`, `nessuna` | `destra` |
| `suonoId` | testo | id di un suono (vedi paragrafo 4) | nessuno |
| `suonoNome` | testo | nome italiano di un suono | nessuno |

Esempio:

```json
{
  "attive": true,
  "suono": true,
  "secondi": 8,
  "entrata": "dissolvenza",
  "uscita": "dissolvenza",
  "suonoId": "g4-selezione"
}
```

Regole di lettura:

- Se il file non esiste o non è JSON valido, il plugin usa i valori predefiniti.
- Se un campo ha un valore non valido, il plugin usa il valore predefinito di quel campo.
- `suonoNome` esiste solo per le impostazioni della versione 1. Se c'è `suonoId`, il plugin ignora `suonoNome`.
- Il plugin scrive il file in modo atomico: prima un file temporaneo, poi la rinomina.

## 3. Variabili d'ambiente

| Variabile | Effetto | Uso |
|---|---|---|
| `TALOS_NOTIFICHE_DIR` | Cambia la cartella dei dati. | Prove |
| `TALOS_NOTIFICHE_TALOS_DIR` | Cambia la cartella di Talos (`~/.talos`). | Prove |
| `TALOS_NOTIFICHE_LINGUA` | Forza la lingua: `it`, `en`, `es`, `de`. | Prove |
| `TALOS_NOTIFICA_MUTO` | Se esiste, il plugin non suona niente. | Prove |
| `TALOS_NOTIFICA_TRACCIA` | Percorso di un file. Il riquadro scrive una riga per ogni fotogramma. | Prove delle animazioni |

## 4. Suoni

| Id | Nome | Origine |
|---|---|---|
| `g4-selezione` | Selezione (Git) | Git per Windows. Suono predefinito. |
| `w1-calendario` | Windows Calendario | `C:\Windows\Media` |
| `w2-messaggi` | Windows Messaggi | `C:\Windows\Media` |
| `w3-email` | Windows Email | `C:\Windows\Media` |
| `w4-generica` | Windows Generica | `C:\Windows\Media` |
| `w5-vicinanza` | Windows Vicinanza | `C:\Windows\Media` |
| `w6-barra` | Windows Barra info | `C:\Windows\Media` |
| `g1-goccia` | Goccia (Git) | Git per Windows |
| `g2-bongo` | Bongo (Git) | Git per Windows |
| `g3-bloop` | Bloop (Git) | Git per Windows |
| `m1-marimba` | Marimba | Sintesi del plugin |
| `m2-marimba-bassa` | Marimba bassa | Sintesi del plugin |

## 5. Temi

Il plugin legge il tema dal campo `ui.theme` di `~/.talos/config.json`.
Il file `src/temi.ts` contiene i colori di 9 temi GobidGroup.
Se il tema non è nella lista, il riquadro usa i colori di `gobidgroup-dark`.

Ogni tema è una riga di testo con 7 colori:

| Chiave | Parte del riquadro |
|---|---|
| `scena` | Colore base del cielo. `keep` = cielo lime originale. |
| `inchiostro` | Lupo, robot, scritta "talos" |
| `banda` | Sfondo della banda |
| `titolo` | Titolo e barra del tempo |
| `testo` | Testo dell'evento |
| `tenue` | Cartella, sessione, ora |
| `bordo` | Bordo del riquadro |

## 6. Altri file di Talos letti dal plugin

| File | Campo | Uso |
|---|---|---|
| `~/.talos/config.json` | `ui.theme`, `permMode` | Tema e modo dei permessi |
| `~/.talos/onboarding.json` | `lingua` | Lingua dei testi |
| `~/.talos/projects/*/sessions/<id>.jsonl` | ultima riga `meta` con `name` | Nome della scheda per il clic |

Il plugin legge questi file. Il plugin non scrive in questi file.
