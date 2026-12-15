# TN-00 Indice della documentazione

| Campo | Valore |
|---|---|
| Prodotto | Plugin `talos-notifiche` per GobidGroup Talos |
| Versione del plugin | 2.0.0 |
| Versione di Talos | 0.1.22 o successiva |
| Sistema | Windows 10 e Windows 11 |
| Lingua | Italiano, scritto secondo le regole STE |

## 1. Scopo

Questa documentazione descrive il plugin `talos-notifiche`.
Il plugin mostra un riquadro sul desktop quando Talos ha bisogno dell'utente.
La documentazione serve per installare, usare, controllare e modificare il plugin.

## 2. Lista dei moduli

| Codice | Titolo | Tipo di modulo |
|---|---|---|
| [TN-00](00-indice.md) | Indice della documentazione | Indice |
| [TN-01](01-descrizione.md) | Descrizione e funzionamento | Descrittivo |
| [TN-02](02-installazione.md) | Installazione e rimozione | Procedura |
| [TN-03](03-uso.md) | Uso del comando /notifiche | Procedura |
| [TN-04](04-configurazione.md) | Impostazioni e file dei dati | Dati di riferimento |
| [TN-05](05-architettura.md) | Architettura del codice | Descrittivo |
| [TN-06](06-guasti.md) | Isolamento dei guasti | Ricerca guasti |
| [TN-07](07-prove.md) | Prove del plugin | Procedura di prova |
| [TN-08](08-sicurezza.md) | Sicurezza | Dati di riferimento |
| [TN-09](09-manutenzione.md) | Manutenzione del codice | Procedura |

## 3. Regole di scrittura

La documentazione segue le regole di ASD-STE100, applicate all'italiano.

- Una frase dice una sola cosa.
- Un'istruzione usa l'imperativo e ha al massimo 20 parole.
- Una frase descrittiva ha al massimo 25 parole.
- Una parola ha un solo significato in tutti i moduli.
- La condizione è scritta prima dell'azione.

## 4. Avvisi

I moduli usano tre tipi di avviso.

| Avviso | Significato |
|---|---|
| **AVVERTENZA** | Un'azione sbagliata può causare la perdita di dati o un rischio per la sicurezza. |
| **ATTENZIONE** | Un'azione sbagliata può bloccare il plugin o Talos. |
| **NOTA** | Informazione utile. Non c'è un rischio. |

## 5. Termini

Ogni termine ha un solo significato.

| Termine | Significato |
|---|---|
| Talos | Il programma GobidGroup Talos. |
| Plugin | Il pacchetto `talos-notifiche`. |
| Evento | Un fatto di Talos che il plugin riceve: fine del turno, richiesta di permesso, domanda. |
| Riquadro | La finestra piccola che il plugin mostra in basso a destra sullo schermo. |
| Scena | La parte alta del riquadro, con il cielo, il lupo, il robot e la scritta "talos". |
| Banda | La parte bassa del riquadro, con il titolo e il testo. |
| Animazione | Il movimento del riquadro quando appare e quando sparisce. |
| Cartella dei dati | La cartella `~/.talos/notifiche`. |
| Cartella del plugin | La cartella che contiene `plugin.json` e `extension.mjs`. |
| Parte nativa | I file `scripts/popup.ps1` e `scripts/riquadro.cs`. |
| Registro | Il file `eventi.log` nella cartella dei dati. |
