# TN-07 Prove del plugin

## 1. Tipi di prova

| File | Contenuto | Sistema | Durata |
|---|---|---|---|
| `test/plugin-notifiche.test.ts` (radice del repository) | 14 prove della logica: impostazioni, menu, comandi, lingue, percorsi, commenti | Tutti. Le prove del menu e dei comandi girano solo su Windows. | Meno di 1 secondo |
| `plugins/talos-notifiche/test/riquadro-windows.test.ts` | 4 prove con riquadri veri: animazioni, fuoco della tastiera, testi ostili, limite dei riquadri, notifiche spente | Solo Windows | Circa 45 secondi |

Le prove usano cartelle temporanee. Le prove non cambiano i dati dell'utente.
Le prove impostano `TALOS_NOTIFICA_MUTO`. I riquadri non suonano.

## 2. Prove della logica

1. Vai nella radice del repository.
2. Scrivi il comando:

```bash
bun test ./test/plugin-notifiche.test.ts
```

3. Controlla che il risultato è `14 pass` e `0 fail`.

Queste prove girano anche con `npm test`, insieme alle altre prove del repository.

## 3. Prove con riquadri veri

**ATTENZIONE:** Durante questa prova, non usare il mouse sopra l'angolo in basso a destra. Il mouse sopra un riquadro ferma il tempo e la prova fallisce.

**NOTA:** La prova apre circa 15 riquadri. I riquadri non prendono la tastiera.

1. Vai nella cartella `plugins/talos-notifiche`.
2. Scrivi il comando:

```bash
bun test ./test
```

3. Controlla che il risultato è `4 pass` e `0 fail`.
4. Controlla che nessun riquadro resta sullo schermo.

## 4. Controllo dei tipi

1. Vai nella cartella `plugins/talos-notifiche`.
2. Scrivi `npm install`. Questo comando installa solo TypeScript e i tipi di Node.
3. Scrivi `npm run typecheck`.
4. Controlla che il comando non scrive errori.

## 5. Prova manuale in Talos

1. Installa il plugin. Vai al modulo [TN-02](02-installazione.md).
2. Scrivi `/notifiche` e apri ogni voce del menu.
3. In "Animazione", scegli le 4 animazioni una dopo l'altra. Guarda ogni anteprima.
4. In "Suono", scegli 2 suoni diversi. Ascolta ogni suono.
5. Scrivi `/language en`. Scrivi `/notifiche stato`. Controlla che i testi sono in inglese.
6. Scrivi `/language it`.
7. Fai una domanda a Talos. Passa a un'altra finestra prima della fine della risposta.
8. Controlla che appare il riquadro "Talos ha finito".
9. Clicca sul riquadro. Controlla che Windows Terminal mostra la scheda della sessione.

## 6. Cosa controllano le prove

| Prova | Guasto che la prova trova |
|---|---|
| Impostazioni rotte | File JSON non valido o valori fuori limite cambiano il comportamento. |
| `suonoNome` vecchio | Le impostazioni della versione 1 perdono il suono scelto. |
| Nomi di sessione | Un id con `../` legge un file fuori dalla cartella di Talos. |
| Menu | Voci senza `label`, Esc che non chiude, host che restituisce il testo della voce, `select` che lancia un errore. |
| Comandi di testo | Valori non validi cambiano le impostazioni. |
| Lingue | Un testo inglese non ha la traduzione spagnola o tedesca. |
| Commenti | Un file sorgente contiene un commento, contro `AGENTS.md`. |
| Animazioni | Il riquadro non parte fuori posizione, non si ferma al suo posto o non esce. |
| Fuoco | Il riquadro prende la tastiera. |
| Testi ostili | Il testo di un evento esegue un comando PowerShell. |
| Limite | Una serie di 18 eventi apre più di 4 riquadri. |
