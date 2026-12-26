export const QUICK_HELP = `## Inizia qui
Scrivi una richiesta e premi **Invio**. Talos mostra la risposta nella chat; l'input resta in basso.

### Token e contesto
- **Contesto~** mostra una barra breve con token e percentuale **attivi** e **archiviati**, stimati rispetto alla finestra del modello. Il valore dopo **/** è la capacità della finestra. Sotto l'input, **7g** è la quota settimanale residua e **reset** il tempo rimasto; **~** davanti alla quota indica un dato non recente. Tutte le finestre e i consumi restano in **/usage**.
- I blocchi **lime** rappresentano il contesto attivo; i **grigi** la quantità originale archiviata, dal più vecchio (scuro) al più recente (chiaro). **Archiviato** e **attivo** hanno percentuali separate rispetto alla finestra del modello. Il materiale grigio è conservato fuori dalla finestra viva; riassunti e riferimenti fanno parte dell'attivo. **×N** indica la scala della barra quando il totale supera una finestra. Dettagli in **/context**.
- Il totale in **/usage** somma i token delle chiamate della sessione, anche input ripetuti e cache: non indica il contesto di una singola richiesta. **≥** significa totale parziale.
- Talos seleziona informazioni rilevanti e gestisce la cronologia con recupero e compattazione secondo la configurazione; i consumi del provider restano reali.
- **ctx~** è una stima locale del contesto, non la misura esatta del payload inviato. La quota ChatGPT è separata. **/usage** mostra dettagli, cache e ultima chiamata.

### Copiare e incollare
- **/copy** copia l'ultima risposta testuale, senza colori del terminale (mantiene il Markdown).
- **/copy una frase** copia soltanto il testo scritto dopo il comando.
- Per selezionare una frase dalla chat: trascina il mouse senza tenere Shift, poi usa **Ctrl+Shift+C** (Windows/Linux) o **Cmd+C** (macOS). Dipende dalle impostazioni del terminale.
- Incolla testo con **Ctrl+Shift+V** o **Cmd+V**. **Alt+V** legge un'immagine dagli appunti; puoi anche usare **/img percorso**.
- I riferimenti **img #N** e **txt #N** sono evidenziati in ciano nel campo di input e nella chat; il contenuto completo viene allegato all'invio.
- **Ctrl+C non è il comando di copia di Talos.**
- **Ctrl+Z** annulla l'ultima modifica al messaggio che stai scrivendo, compresi testi e immagini incollati; **Ctrl+Y** o **Ctrl+Shift+Z** la ripete. Con i tasti Vim, in modalità comandi: **u** annulla, **U** o **Ctrl+R** ripete, **v** seleziona caratteri e **V** righe intere.

### Fermare senza perdere il controllo
- Se il salvataggio di conversazione, coda o consumi fallisce, compare un avviso con la causa (per esempio disco pieno o permesso negato). Resta visibile finché le scritture falliscono; dopo una scrittura riuscita scompare in 5 secondi. La ripresa non garantisce il recupero dei dati precedenti non salvati.
- Primo **Ctrl+C**: avviso, nessuna azione. Secondo **Ctrl+C entro 2 secondi**: conferma l'azione indicata (fermare il lavoro, svuotare la bozza o uscire).
- Un altro tasto annulla la conferma. **Esc** ferma subito il lavoro; in un menu o una domanda chiude solo quel pannello.
- Fermare il lavoro conserva i messaggi in coda e li mette in pausa. **Alt+Q** apre la gestione per riprenderli o eliminarli. I processi in background si gestiscono con **/shell**.
- **/quit** esce direttamente. Le chat già inviate restano salvate; una bozza si conserva solo se la metti da parte con **Ctrl+S** (**/drafts** la riprende, anche dopo la chiusura).

### Messaggi in attesa
- Le domande di Talos compaiono subito in una card sopra l'input. **Invio** invia la risposta; **Canc** o la voce **Salta** saltano la domanda aperta; **Parlane in chat** la lascia senza risposta e torna al prompt per discuterne. Con piu' domande, **←/→** passa dall'una all'altra. **Alt+↓** torna al prompt conservando la domanda e la bozza della risposta; **Alt+↑** o un clic la riaprono.
- Sopra l'input, il punto **•** indica i messaggi in attesa e quando verranno consegnati; la riga rientrata **↳** mostra il prossimo messaggio. Normalmente partono in ordine dopo la risposta corrente; **Alt+Q** mostra tutti i messaggi.
- **Alt+Q** o **/queue** (anche **/coda**) apre subito la coda: frecce per scegliere, **Invio** modifica, **Canc** elimina, **Shift+Su/Giù** riordina, **p** mette in pausa o riprende.
- **Alt+S** invia subito il testo che stai scrivendo, anche durante la risposta; se l'input è vuoto, invia la prima richiesta in coda. Nella coda, **s · Invia subito** invia il messaggio selezionato. Talos interrompe la generazione e riparte con il nuovo input; un'operazione già avviata termina prima. **Alt+Invio** è un alias nei terminali che lo inoltrano.
- Con **almeno 3 richieste** in coda, **Alt+T** le invia subito insieme e chiede all'agente di ingaggiare il team per implementarle tutte. Nella gestione coda puoi usare anche **g · Invia al team**. I comandi sono esclusi e la bozza che stai scrivendo resta intatta. Fino alla consegna puoi ancora modificare le singole richieste; il gruppo viene conservato anche al riavvio, in pausa.
- **t** sceglie tra “dopo la risposta” e “durante il lavoro”. Questa seconda modalità attende la risposta o l'operazione corrente senza interromperla.
- Mentre gestisci o modifichi la coda nessun messaggio viene consegnato. **Invio** salva la modifica, **Esc** la annulla e conserva l'originale. La bozza precedente resta intatta.
- Un messaggio compare nella conversazione solo alla consegna, con il badge compatto **Coda** sulla stessa riga del testo. Da quel momento non è più modificabile nella coda.
- La coda è salvata per chat, con ordine, modifiche confermate, testo incollato e immagini. Dopo la chiusura, il normale avvio riprende la chat con l'ultima coda pendente; una chat scelta esplicitamente ha precedenza. Aprire la chat lascia i messaggi **in pausa**. Quando Talos è a riposo, **Invio** riprende la coda, anche con input vuoto; un nuovo prompt viene aggiunto in fondo e avvia la consegna. Puoi anche usare **Alt+Q**, poi **p** per riprenderli oppure **s** per inviarne uno subito.

### Modalità fast
- **/fast on** attiva la modalità veloce per ChatGPT/OpenAI, **/fast off** la disattiva, **/fast status** mostra lo stato. Quando è attiva, **fast** compare accanto al modello. La preferenza è salvata per i prossimi avvii.
- Fast richiede il relativo supporto del modello e del provider e può aumentare i consumi.

### Ritrovare le chat
- **/new** apre una chat vuota: la precedente resta salvata.
- **/resume** apre la ricerca delle chat salvate; scrivi per filtrare, usa le frecce e Invio, Esc per annullare.
- **/rename Titolo** assegna un nome riconoscibile alla chat corrente.
- **/sessions** mostra gli ID; **/resume ID** riprende una chat specifica.

### Leggere e navigare
- Con collaboratori attivi, **Giù** dal prompt vuoto seleziona le sessioni; **Alt+A** o **/agents** attiva lo stesso elenco. **Su/Giù** seleziona e **Invio** apre. Ogni riga mostra attività, durata e token. Per tornare scegli **main** e premi **Invio**; se il collaboratore visualizzato viene rimosso, il ritorno a **main** è automatico. Nella sua vista **PageUp/PageDown** scorre l'output e **End** riprende il seguito automatico.
- **PageUp / PageDown**, rotella o **Shift+Su/Giù** scorrono la conversazione senza spostare l'input. **Alt+Su/Giù** salta da una tua richiesta all'altra.
- Nelle richieste di permesso i tasti con il numero della voce rispondono subito; il bypass chiede anche **Invio**.
- **Su/Giù** in fondo alla chat richiamano le richieste precedenti. **Tab** completa i comandi.
- **Alt+R** o **/history** cerca fra i messaggi scritti nelle chat di questo progetto; **Invio** ne rimette uno nel campo senza inviarlo.
- **Ctrl+X Ctrl+E** o **/editor** apre il messaggio nel tuo editor (**VISUAL** o **EDITOR**, altrimenti nano o vi). Quando salvi e chiudi, il testo torna nel campo.
- In una richiesta di permesso, **No, e di' cosa fare invece** blocca l'azione e manda a Talos le tue istruzioni.
- **Ctrl+R** o **/agents** apre le chat dei sub agent: Invio o clic entra nella conversazione, dove puoi scrivere all'agente. La chat principale resta nell'elenco e ogni chat conserva la propria bozza. **Ctrl+O** apre i file modificati; **Ctrl+G** o **/todo** apre le attività.
- **/commands** apre tutti i comandi, con ricerca. **/help** riapre questa guida.

Le scorciatoie descritte valgono nella TUI interattiva. In terminali remoti, copia e selezione dipendono anche dal client; via SSH /copy manda il testo agli appunti del tuo terminale, se accetta OSC 52.
`;
