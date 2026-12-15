# TN-01 Descrizione e funzionamento

## 1. Scopo del plugin

L'utente non sta sempre davanti al terminale.
Il plugin mostra un riquadro sul desktop quando Talos ha bisogno dell'utente.
Il riquadro non prende la tastiera. L'utente continua a scrivere nella sua finestra.

## 2. Eventi che mostrano il riquadro

| Evento di Talos | Titolo del riquadro | Testo del riquadro |
|---|---|---|
| `lifecycle` con `Stop` | Talos ha finito | Inizio dell'ultimo messaggio di Talos |
| `lifecycle` con `PermissionRequest` | Talos chiede una conferma | Azione e dettaglio della richiesta |
| `tool_call` con `ask_user` | Talos ti fa una domanda | Testo della domanda |

Il plugin non mostra il riquadro in questi casi:

- Le notifiche sono spente (`/notifiche off`).
- L'evento `Stop` viene da un sotto-agente (campo `teammate_name`).
- Il modo dei permessi è `bypassPermissions`. In questo modo Talos non chiede conferme.
- Il sistema non è Windows.
- Il plugin ha già aperto 4 riquadri negli ultimi 10 secondi.

## 3. Aspetto del riquadro

Il riquadro ha due parti.

1. La scena copia la schermata iniziale di Talos: cielo, nuvole, uccello, lupo, robot, scritta "talos".
2. La banda contiene il titolo, la cartella, la sessione, l'ora e il testo dell'evento.

Una barra sottile tra la scena e la banda mostra il tempo che resta.
I colori seguono il tema scelto con `/theme`.
Se il tema è `auto`, il riquadro segue il modo chiaro o scuro di Windows.

## 4. Comportamento del riquadro

| Azione dell'utente | Risultato |
|---|---|
| Nessuna azione | Il riquadro sparisce dopo il tempo scelto (da 2 a 60 secondi). |
| Il mouse sta sopra il riquadro | Il tempo si ferma. |
| Clic sul riquadro | Il plugin apre la scheda della sessione in Windows Terminal e porta avanti la finestra. Il riquadro sparisce. |

Se ci sono più riquadri insieme, il plugin li mette uno sopra l'altro.
La pila ha al massimo 4 posti.

## 5. Animazioni

L'utente sceglie una animazione. La stessa animazione vale quando il riquadro appare e quando sparisce.

| Valore | Nome nel menu | Movimento |
|---|---|---|
| `destra` | Scorre a destra | Il riquadro entra da destra ed esce verso destra. |
| `basso` | Scorre in basso | Il riquadro sale dal basso e scende verso il basso. |
| `dissolvenza` | Dissolvenza | Il riquadro non si muove. L'opacità cambia lentamente. |
| `nessuna` | Nessuna | Il riquadro appare e sparisce subito. |

## 6. Suono

Il plugin suona un file WAV quando il riquadro appare.
L'utente sceglie il suono nel menu oppure spegne il suono.
La lista contiene 12 suoni:

- 6 suoni di Windows 11 (cartella `C:\Windows\Media`).
- 4 suoni di Git per Windows (cartella di mintty).
- 2 suoni di marimba. Il plugin crea questi file da solo.

Se un file di Windows o di Git non esiste sul computer, il suono non è nella lista.

## 7. Lingua

I testi del menu e del riquadro seguono la lingua di Talos (`/language`).
Le lingue sono: italiano, inglese, spagnolo, tedesco.
Il plugin legge la lingua dal campo `lingua` del file `~/.talos/onboarding.json`.
