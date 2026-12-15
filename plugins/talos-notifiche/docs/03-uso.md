# TN-03 Uso del comando /notifiche

## 1. Menu

1. Scrivi `/notifiche` senza argomenti.
2. Usa le frecce per scegliere una voce.
3. Premi Invio per aprire la voce.
4. Premi Esc per tornare indietro o per chiudere il menu.

Quando il menu si chiude, Talos scrive una riga di riepilogo. Esempio:

```text
Notifiche accese · suono Selezione (Git) · 8 s · animazione dissolvenza
```

### 1.1 Voci del menu

| Voce | Azione con Invio |
|---|---|
| Notifiche: accese / spente | Accende o spegne le notifiche. |
| Suono: nome | Apre la lista dei suoni. |
| Durata: N s | Apre la lista delle durate: 4, 6, 8, 12, 20 secondi. |
| Animazione: nome | Apre la lista delle animazioni. |
| Notifica di prova | Mostra un riquadro di prova. |
| Chiudi | Chiude il menu. |

### 1.2 Lista dei suoni

1. Scegli un suono con le frecce.
2. Premi Invio. Il plugin suona il file e lo usa per le notifiche.
3. Se il suono ti piace, premi Esc.

La prima voce della lista spegne o accende il suono.
Il segno ✓ mostra il suono in uso.

### 1.3 Lista delle animazioni

1. Scegli una animazione con le frecce.
2. Premi Invio. Il plugin mostra un riquadro di anteprima con questa animazione.
3. Se l'animazione ti piace, premi Esc.

**NOTA:** Se le notifiche sono spente, il plugin salva la scelta ma non mostra l'anteprima.

**NOTA:** Se la voce dice "mista", l'animazione di entrata e quella di uscita sono diverse. Una scelta nella lista le rende uguali.

## 2. Comandi di testo

I comandi di testo fanno la stessa cosa del menu, senza il menu.

| Comando | Risultato |
|---|---|
| `/notifiche stato` | Scrive lo stato, il tema, l'ultimo evento e l'aiuto. |
| `/notifiche prova` | Mostra un riquadro di prova. |
| `/notifiche on` | Accende le notifiche. |
| `/notifiche off` | Spegne le notifiche. |
| `/notifiche suono on` | Accende il suono. |
| `/notifiche suono off` | Spegne il suono. Il riquadro appare lo stesso. |
| `/notifiche suoni` | Apre solo la lista dei suoni. |
| `/notifiche durata N` | Imposta la durata. N è un numero intero da 2 a 60. |
| `/notifiche animazione X` | Imposta l'animazione. X è `destra`, `basso`, `dissolvenza` o `nessuna`. |
| `/notifiche aiuto` | Scrive la lista dei comandi. |

Se un valore non è valido, il comando non cambia niente e scrive l'uso corretto.
I comandi sono uguali in tutte le lingue. Solo i testi delle risposte cambiano.

## 3. Uso senza interfaccia

Se Talos non ha un'interfaccia (per esempio in modo RPC o SDK), `/notifiche` senza argomenti non apre il menu.
In questo caso il comando scrive lo stato, come `/notifiche stato`.
