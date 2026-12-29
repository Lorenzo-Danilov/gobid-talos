# Integrazioni: usare Talos dentro le tue applicazioni

Qualsiasi script, servizio o flusso Python, JavaScript o TypeScript puo' usare Talos senza modificarlo.
Gli esempi sono in Python; le stesse cose in JavaScript e TypeScript sono [piu' sotto](#javascript-e-typescript).
Talos si puo' aggiornare senza rifare l'integrazione, perche' lei gli parla solo attraverso i punti descritti qui.

| Cosa vuoi fare | Cosa usi |
|---|---|
| Una richiesta a Talos da uno script | `talos.ask` |
| Piu' richieste nella stessa chat | `talos.Talos` |
| Un'applicazione con i suoi passi seguiti e visibili | `talos.App` |
| Un grafo LangGraph con passi Talos | `App.talos_step` e `App.invoke` |
| Fermare o permettere le azioni di Talos dal tuo codice | `on_tool` e `on_permission` |
| Una tua funzione usata da Talos come strumento | `talos.serve` (server MCP) |
| Regole fisse decise dall'azienda | `automationFlows` in [regole-aziendali.md](regole-aziendali.md) |
| Vedere tutto dentro Talos | `/enterprise` e `/integrations` |
| Una tua applicazione amministrativa | `talos enterprise serve` |
| Uno o piu' Talos gestiti dallo stesso programma | `talos.Sources` |
| Un pannello pronto nel browser | `talos dashboard` |

## Installazione

Serve il comando `talos` e Python 3.10 o successivo. L'SDK non ha dipendenze.

    pip install ./packages/python

Il pacchetto si chiama `gobidgroup-talos` e non e' su PyPI: `pip install talos` scarica un progetto di altri, che usa lo stesso nome: non installarli nello stesso ambiente.

## In qualsiasi script

```python
import talos

print(talos.ask("Riassumi il file relazione.md", cwd="/srv/dati").text)

with talos.Talos(cwd="/srv/dati") as chat:
    chat.ask("Leggi ordini.csv")
    print(chat.ask("Quali ordini sono in ritardo?").text)
```

Nei programmi asincroni c'e' `ask_async`. Le opzioni sono `cwd`, `model`, `automation_flow`, `on_tool`, `on_permission`, `env`, `timeout` e `command`.
`automation_flow` deve esistere nelle regole aziendali, altrimenti Talos non parte. Senza, valgono solo le regole generali.

## Un'applicazione con i passi visibili

```python
import talos

app = talos.App("fatture", "Controllo fatture", kind="service", cwd="/srv/fatture")

@app.step("leggi")
def leggi():
    return open("fattura.txt").read()

@app.step("salva", after="riassumi")
def salva(testo):
    open("riassunto.txt", "w").write(testo)

with app, app.run():
    testo = leggi()
    salva(app.ask("riassumi", "Riassumi questa fattura: " + testo).text)
```

- `@app.step` segue una funzione, anche asincrona: inizio, fine ed errore. `after` disegna le frecce della mappa.
- `app.ask` e' un passo svolto da Talos, con chat e consumi. Ogni passo apre una chat nuova: riceve solo il testo che gli passi.
- Fuori da `app.run()` le funzioni lavorano normalmente e non vengono registrate. Vale anche per i thread creati a mano, se non copi il contesto con `contextvars`.
- `kind` puo' essere `flow`, `app` o `service`.

## Un flusso LangGraph

```python
from typing import TypedDict
from langgraph.graph import END, START, StateGraph
import talos

class Stato(TypedDict, total=False):
    bene: str
    testo: str

with talos.App("schede-beni", "Schede dei beni", automation_flow="schede-beni", cwd="/srv/schede") as app:
    builder = StateGraph(Stato)
    builder.add_node("leggi", lambda stato: {"bene": "trattore"})
    builder.add_node("scrivi", app.talos_step("scrivi", lambda stato: f"Scrivi la scheda di {stato['bene']}", output="testo"))
    builder.add_edge(START, "leggi")
    builder.add_edge("leggi", "scrivi")
    builder.add_edge("scrivi", END)
    risultato = app.invoke(builder.compile(), {})
```

`app.invoke` ricava la mappa dal grafo e segna l'esito di ogni passo, senza `@app.step`. Se un passo usa `interrupt`, l'esecuzione resta "in attesa di una persona"; la ripresa con `Command(resume=...)` compare come una nuova esecuzione.

- Il nome dato a `app.talos_step` deve essere lo stesso di `add_node`.
- `app.invoke` e' sincrono. In un programma asincrono usa `asyncio.to_thread`.
- Vengono seguiti i passi del grafo principale; quelli dei sottografi no.

## Influenzare Talos dal tuo codice

```python
def controlla(strumento, dati):
    if strumento == "bash":
        return "Qui i comandi non sono permessi"
    return None

talos.App("fatture", "Controllo fatture", on_tool=controlla, on_permission=lambda azione, dettaglio: azione == "write_file")
```

- `on_tool` vede ogni strumento prima che parta, anche quelli chiamati dentro un programma `execute`. Un testo lo ferma, `None` lo lascia proseguire verso i permessi normali: non puo' aggirarli.
- `on_permission` risponde quando Talos chiede conferma. Se manca, la risposta e' no. Per dire anche il motivo del rifiuto restituisci `(False, "motivo")`, in JavaScript `{ allow: false, reason: "motivo" }`: il motivo arriva a Talos.
- La modalita' dei permessi si sceglie all'avvio con `env={"TALOS_PERM_MODE": "plan"}`. Per cambiarla a chat aperta, in Python: `chat.request("configure", permMode="plan")`; per il modello `chat.request("model", model="servizio/modello")`.
- Talos usa le impostazioni dell'utente che avvia il programma: cio' che li' e' gia' permesso non chiede conferma. Per un'applicazione senza nessuno davanti usa un flusso aziendale con `"permissionModes": []` e i divieti necessari.
- Il testo che passi e' sempre un messaggio: `!`, `/` e `@` all'inizio non diventano comandi ne' allegati.
- Se Talos fa una domanda risponde `on_question(testo, scelte)`. Se manca, l'SDK dice che non c'e' nessuno e il lavoro continua. I sub-agenti partono solo con `agents=True` (in JavaScript `agents: true`): Talos aspetta il loro risultato e ogni loro strumento passa da `on_tool` e `on_permission` come i suoi.
- Per cambiare cio' che uno strumento riceve, `on_tool` restituisce i nuovi argomenti completi come dizionario, in JavaScript `{ input: {...} }`. Permessi e conferme si calcolano sui nuovi argomenti; gli hook hanno gia' visto quelli di partenza.
- Se il tuo codice non risponde entro due minuti, si chiude o va in errore, lo strumento non parte.

## Una tua funzione come strumento di Talos

Se il programma usa gia' l'SDK, passa la funzione alla chat: gira nel tuo processo, senza server da avviare.

```python
prezzo = talos.ProgramTool(lambda bene: {"bene": bene, "euro": 1200}, "prezzo_bene", "Dice il prezzo di un bene",
    {"type": "object", "properties": {"bene": {"type": "string"}}, "required": ["bene"]})
print(talos.ask("Quanto costa il trattore?", program_tools=[prezzo]).text)
```

In JavaScript: `programTools: [{ name, description, inputSchema, run: ({ bene }) => ... }]`. Al massimo 64 strumenti, con nomi diversi da quelli di Talos. La funzione non chiede conferma, perche' e' codice tuo, ma passa da `on_tool`.

Per usarla anche dal terminale o da altri programmi serve un server:

```python
import talos

def cerca_cliente(nome):
    return {"nome": nome, "stato": "attivo"}

talos.serve(cerca_cliente, "cerca_cliente", "Cerca un cliente per nome",
    {"type": "object", "properties": {"nome": {"type": "string"}}, "required": ["nome"]})
```

Il programma e' un server MCP locale. Si collega cosi':

    echo '{"command":"python3","args":["/percorso/strumento.py"]}' | talos mcp add-json clienti

Per un grafo LangGraph c'e' `talos.serve_graph(grafo, nome, descrizione, schema)`. Valgono `allowedMcpServers` e i permessi degli strumenti MCP.

## JavaScript e TypeScript

Funziona con Node 20 o successivo e con Bun. I tipi sono inclusi.

    npm install gobidgroup-talos

```ts
import { App, Talos, ask, serve } from "gobidgroup-talos/client";

console.log((await ask("Riassumi il file relazione.md", { cwd: "/srv/dati" })).text);

const app = new App("fatture", "Controllo fatture", {
  kind: "service",
  cwd: "/srv/fatture",
  onTool: nome => nome === "bash" ? "Qui i comandi non sono permessi" : undefined,
  onPermission: azione => azione === "write_file",
});
const leggi = app.step("leggi", async () => "testo della fattura");
const salva = app.step("salva", async (testo: string) => testo.length, { after: "riassumi" });

await app.run(async () => {
  const testo = await leggi();
  await salva((await app.ask("riassumi", "Riassumi: " + testo)).text);
});
await app.close();
```

| Python | JavaScript e TypeScript |
|---|---|
| `talos.ask(testo, cwd=...)` | `ask(testo, { cwd })` |
| `with talos.Talos() as chat` | `new Talos()`, poi `close()` |
| `@app.step("nome", after=...)` | `app.step("nome", funzione, { after })` |
| `app.talos_step(nome, prompt, output=...)` | `app.talosStep(nome, prompt, { output: risposta => ({ ... }) })` |
| `app.invoke(grafo, dati, config)` | uguale, con `await` e `@langchain/langgraph` |
| `talos.serve(funzione, nome, descrizione, schema)` | `serve(funzione, { name, description, inputSchema })`: la funzione riceve un solo oggetto |
| `automation_flow`, `on_tool`, `on_permission` | `automationFlow`, `onTool`, `onPermission` |
| `effort`, `tools`, `exclude_tools`, `add_dirs`, `agent`, `fallback_model` | `effort`, `tools`, `excludeTools`, `addDirs`, `agent`, `fallbackModel` |
| `on_event` nel costruttore, per gli eventi senza una richiesta in corso | `onEvent` in `new Talos` |
| `model()`, `commands()`, `history()`, `rename()`, `archive()` | gli stessi nomi |
| `chats(archived=True)`, anche le chat archiviate | `chats({ archived: true })` |
| `program_tools`, `agents` | `programTools`, `agents` |
| `timeout` in secondi | `timeoutMs` in millisecondi |

- Di norma viene avviato il Talos installato insieme al pacchetto. Per usare quello del computer passa `command: ["talos"]`.
- `ask` accetta `signal` per annullare la richiesta.
- Finche' non chiami `close()` il programma resta aperto.
- L'SDK avvia un processo: funziona sul server, non nel browser.

## Rust e app desktop

`packages/desktop/crates/sdk` e' lo stesso SDK per i programmi Rust, app desktop compresa: `ask`, `Talos`, `Enterprise` e `Server`, che avvia `talos enterprise serve` e lo chiude da solo. Esempi e limiti sono nel suo README.

## Il menu dentro Talos

- `/enterprise`: regole aziendali, flussi e integrazioni. Dal menu le regole si leggono soltanto; si cambiano dall'applicazione aziendale.
- `/integrations`: ogni applicazione con mappa dei passi, esecuzioni, consumi ed errori.

Le integrazioni hanno un tipo (`flow`, `app`, `service`), quindi il menu accoglie anche applicazioni che non sono flussi.

## Endpoint per la tua applicazione amministrativa

    TALOS_BACKEND_ADMIN_TOKEN=<almeno 32 caratteri casuali> talos enterprise serve

Ascolta solo su `127.0.0.1:8787` (porta: `TALOS_BACKEND_PORT`). Per l'accesso da un altro computer usa un tunnel autenticato.
Ogni richiesta porta `Authorization: Bearer <token>`. Chiama gli endpoint dal server della tua applicazione, non dal browser: il token vede tutto.

| Richiesta | Risposta |
|---|---|
| `GET /api/admin/enterprise` | Versione, regole aziendali e flussi |
| `GET /api/admin/integrations` | Integrazioni con l'ultima esecuzione |
| `GET /api/admin/integrations/:id` | Mappa: `nodes` ed `edges` |
| `GET /api/admin/integrations/:id/runs` | Ultime 50 esecuzioni, con consumi |
| `GET /api/admin/integrations/:id/runs/:run` | Passi di un'esecuzione, uno per uno |

Con `TALOS_BACKEND_ADMIN_TOKEN` si legge soltanto, e i comandi degli hook e l'indirizzo della telemetria non vengono mostrati. Il comando non apre chat ne' account.
Per modificare serve la chiave di gestione, qui sotto.
Si vedono solo le integrazioni dell'utente e del computer su cui gira il comando: per piu' computer usa [piu' fonti](#uno-o-piu-talos-come-fonti). `talos enterprise show` stampa regole, flussi e integrazioni in JSON.

## Gestire tutto Talos da un'applicazione

    TALOS_BACKEND_MANAGE_TOKEN=<altri 32 caratteri casuali, diversi> talos enterprise serve

Regole aziendali e personali, flussi, impostazioni, strumenti, hook, server MCP, skill, plugin, agenti, comandi, estensioni, workflow, temi, memorie e chat passano tutti da qui, con una sola chiamata.

```python
import talos

azienda = talos.Enterprise(token="...")
regole = azienda.call("company.read")
azienda.call("company.set", revision=regole["revision"], set={"deniedModels": ["vietato/*"]})
azienda.call("skills.save", name="scrivi-schede", description="Quando serve una scheda", body="Scrivi la scheda.")

grafo = azienda.graph("id-progetto", "id-chat")
for ricordo in azienda.follow("id-progetto", "id-chat"):
    print(ricordo["summary"])
```

```ts
import { Enterprise } from "gobidgroup-talos/client";

const azienda = new Enterprise({ token: process.env.CHIAVE_TALOS });
const { revision } = await azienda.call<{ revision: string }>("company.read");
await azienda.call("flows.save", { name: "schede", rules: { limits: { costUsd: 2 } }, revision });

const grafo = await azienda.graph("id-progetto", "id-chat");
for await (const ricordo of azienda.follow("id-progetto", "id-chat")) console.log(ricordo.summary);
```

Senza `token` gli SDK leggono `TALOS_BACKEND_MANAGE_TOKEN`. L'indirizzo normale e' `http://127.0.0.1:8787`; fuori dal computer e' accettato solo `https`.

### Uno o piu' Talos come fonti

Con `Sources` non serve avviare nulla ne' creare chiavi: l'SDK accende Talos quando serve e lo chiude alla fine. Ogni fonte e' uno di questi casi:

| Fonte | Cosa scrivere |
|---|---|
| Il Talos di questo computer | `{"name": "Portatile"}` |
| Un altro Talos di questo computer, con impostazioni e chat sue | `{"name": "Prove", "home": "/srv/talos-prove"}` |
| Un Talos gia' avviato altrove | `{"name": "Server", "url": "https://talos.example.com", "tokenEnv": "TALOS_SERVER"}` |

`home` e' la cartella che contiene `.talos`. `tokenEnv` e' il nome della variabile con la chiave di gestione di quel Talos; nel codice si puo' passare anche `token`.

```python
import talos

with talos.Sources([
    {"name": "Portatile"},
    {"name": "Server", "url": "https://talos.example.com", "tokenEnv": "TALOS_SERVER"},
]) as fonti:
    print(fonti.get("Server").call("skills.list"))
    for nome, esito in fonti.call_all("skills.list").items():
        print(nome, esito.value if esito.ok else esito.error)
    print(fonti.talos("Portatile").ask("Riassumi relazione.md").text)
```

```ts
import { Sources } from "gobidgroup-talos/client";

const fonti = new Sources([
  { name: "Portatile" },
  { name: "Server", url: "https://talos.example.com", tokenEnv: "TALOS_SERVER" },
]);
const esiti = await fonti.callAll("skills.list");
const pannello = await fonti.dashboard();
await fonti.close();
```

`get` restituisce un `Enterprise`, quindi valgono tutte le operazioni di gestione. `talos` apre una chat ed e' solo per le fonti di questo computer. Se una fonte non risponde, `call_all` e `callAll` lo dicono per quella e continuano con le altre.

Per non ripetere l'elenco, salvalo in `~/.talos/sources.json`: lo leggono sia `Sources()` senza argomenti sia `talos dashboard`. Nel file i token non sono ammessi, si usa `tokenEnv`.

Gli endpoint di Talos ascoltano solo sul computer dove girano. Per raggiungere un altro computer usa un proxy https oppure un tunnel SSH, per esempio `ssh -N -L 8790:127.0.0.1:8787 utente@server`, e come `url` scrivi `http://127.0.0.1:8790`.

### Dashboard

    talos dashboard

Apre nel browser il pannello con chat, sessioni, consumi, memoria, grafo, componenti, regole e impostazioni. Non serve altro oltre a Talos. Con piu' fonti compare in alto la scelta del Talos da guardare.

| Opzione | Effetto |
|---|---|
| `--read-only` | mostra tutto ma non permette modifiche |
| `--port 4000` | usa questa porta; senza, la prima libera da 3220 |
| `--sources elenco.json` | usa questo elenco di fonti |
| `--no-open` | scrive l'indirizzo senza aprire il browser |

- **Accesso:** il pannello risponde solo da questo computer e solo a chi apre l'indirizzo stampato dal comando, che contiene una chiave nuova a ogni avvio. Dopo un riavvio usa il nuovo indirizzo, e non condividerlo.
- **Chiavi dei Talos:** restano nel programma, il browser non le riceve.
- **Dal codice:** `fonti.dashboard()` apre lo stesso pannello con le fonti del tuo programma e lo chiude insieme a lui.

### Operazioni

`azienda.operations()` restituisce questo elenco dalla versione installata.

| Operazione | Tipo | Cosa fa | Campi |
|---|---|---|---|
| `company.view` | lettura | Regole aziendali in vigore, flussi e file da cui arrivano | - |
| `company.read` | lettura | Contenuto completo di un file di regole aziendali, con la revisione da rimandare per modificarlo | `source` |
| `company.set` | modifica | Cambia i campi indicati delle regole aziendali e lascia gli altri | `revision`, `set`, `remove`, `source` |
| `flows.save` | modifica | Crea o sostituisce un flusso di automazione aziendale | `name`, `rules`, `revision`, `source` |
| `flows.remove` | modifica | Toglie un flusso di automazione aziendale | `name`, `revision`, `source` |
| `rules.read` | lettura | Regole personali dei permessi | - |
| `rules.save` | modifica | Sostituisce le regole personali dei permessi | `revision`, `permissions` |
| `tools.set` | modifica | Permette, chiede conferma o vieta uno strumento | `name`, `rule`, `revision` |
| `settings.schema` | lettura | Impostazioni esistenti, con tipo e spiegazione | - |
| `settings.read` | lettura | Impostazioni di Talos; le chiavi salvate sono nascoste | - |
| `settings.set` | modifica | Cambia le impostazioni indicate: modello, impegno, lingua, provider e tutte le altre | `revision`, `set`, `remove` |
| `tools.list` | lettura | Strumenti di Talos con la regola personale; quelli dei server MCP hanno nome mcp__server__strumento | - |
| `hooks.list` | lettura | Hook aziendali e propri; i valori delle variabili sono nascosti | `project` |
| `hooks.save` | modifica | Crea o sostituisce un hook; quelli aziendali si cambiano con company.set | `id`, `hook`, `project` |
| `hooks.remove` | modifica | Toglie un hook | `id`, `project` |
| `mcp.list` | lettura | Server MCP; chiavi e intestazioni sono nascoste | - |
| `mcp.save` | modifica | Crea o sostituisce un server MCP; un valore nascosto rimandato uguale resta com'era | `name`, `server` |
| `mcp.enable` | modifica | Accende o spegne un server MCP | `name`, `enabled` |
| `mcp.remove` | modifica | Toglie un server MCP | `name` |
| `skills.list` | lettura | Skill disponibili | `project` |
| `agents.list` | lettura | Agenti integrati, personali, dei plugin e dei progetti, con la provenienza | `project` |
| `skills.overview` | lettura | Skill personali e dei progetti, e quelle di altre app da importare | `project` |
| `skills.import` | modifica | Copia fra le skill personali una skill di un'altra app | `name`, `app` |
| `skills.read` | lettura | Testo e file di una skill | `name`, `project` |
| `skills.save` | modifica | Crea o sostituisce una skill | `name`, `description`, `body`, `files`, `allowedTools`, `overwrite`, `replaceHeader`, `project` |
| `skills.remove` | modifica | Elimina una skill dell'utente o del progetto | `name`, `project` |
| `plugins.list` | lettura | Plugin installati | - |
| `plugins.install` | modifica | Installa un plugin da una cartella o da un repository | `source`, `plugin`, `disabled`, `confirm` |
| `plugins.enable` | modifica | Attiva o disattiva un plugin | `name`, `enabled`, `confirm` |
| `plugins.update` | modifica | Aggiorna un plugin; senza confirm dice soltanto cosa cambierebbe | `name`, `confirm` |
| `catalogs.list` | lettura | Cataloghi di plugin salvati e plugin che offrono | - |
| `catalogs.save` | modifica | Aggiunge un catalogo di plugin, o lo aggiorna | `source`, `autoUpdate` |
| `catalogs.remove` | modifica | Toglie un catalogo di plugin | `name` |
| `plugins.remove` | modifica | Rimuove un plugin con le sue impostazioni | `name` |
| `files.list` | lettura | File di agents, prompts, extensions, workflows, themes | `kind`, `project` |
| `files.read` | lettura | Testo di un agente, comando, estensione, workflow o tema | `kind`, `name`, `project` |
| `files.save` | modifica | Crea o sostituisce un agente, comando, estensione, workflow o tema | `kind`, `name`, `content`, `overwrite`, `project` |
| `files.remove` | modifica | Elimina un agente, comando, estensione, workflow o tema | `kind`, `name`, `project` |
| `memory.projects` | lettura | Progetti con memorie o chat | - |
| `memory.list` | lettura | Memorie di un progetto | `project` |
| `memory.read` | lettura | Una memoria del progetto | `project`, `name` |
| `memory.save` | modifica | Crea o aggiorna una memoria del progetto; i link si scrivono [[nome]] | `project`, `name`, `description`, `type`, `body`, `source`, `supersedes` |
| `memory.remove` | modifica | Elimina una memoria del progetto | `project`, `name` |
| `memory.graph` | lettura | Grafo a pagine: delle memorie del progetto, o di una chat se la indichi | `project`, `chat`, `offset`, `limit` |
| `memory.map` | lettura | Grafo a pagine di tutto cio' che Talos puo' richiamare in un progetto: memorie, chat, attivita', compiti, note, decisioni e file | `project`, `offset`, `limit` |
| `chats.memory` | lettura | Ricordi di una chat in ordine, per leggerli a pezzi | `project`, `chat`, `after`, `limit` |
| `chats.remember` | modifica | Aggiunge un ricordo a una chat, collegato ad altri; entra nel grafo alla richiesta successiva | `project`, `chat`, `app`, `subject`, `summary`, `body`, `links`, `terms` |
| `chats.list` | lettura | Chat di un progetto | `project` |
| `chats.read` | lettura | Messaggi di una chat, a pagine | `project`, `chat`, `offset`, `limit` |
| `chats.rename` | modifica | Cambia il nome di una chat | `project`, `chat`, `name` |
| `chats.archive` | modifica | Archivia una chat o la riporta fra quelle visibili | `project`, `chat`, `archived` |
| `usage.read` | lettura | Consumi di un progetto per giorno, modello e provider; il costo e' solo quello dichiarato dai provider | `project` |
| `workflows.list` | lettura | Workflow di /workflow con passi e ultima esecuzione; senza progetto quelli di tutti | `project` |
| `schedules.list` | lettura | Richieste e workflow pianificati, con la chat a cui appartengono | - |
| `schedules.cancel` | modifica | Annulla una pianificazione | `id`, `chat` |
| `queue.list` | lettura | Lavori in coda e messaggi in attesa di un progetto | `project` |
| `evals.list` | lettura | Risultati delle prove sui plugin, dal piu' recente | - |
| `knowledge.list` | lettura | Mappe del codice di un progetto, con le note | `project` |
| `learnings.list` | lettura | Cio' che Talos ha imparato su chi lavora in un progetto | `project` |
| `learnings.remove` | modifica | Dimentica una cosa imparata | `project`, `id` |
| `sessions.open` | lettura | Talos aperti ora nel terminale e quali aspettano una risposta | - |
| `health.read` | lettura | Controllo di Talos: programma, impostazioni, accessi e modello | `project` |
| `project.files` | lettura | File e cartelle di un progetto; quelli riservati sono esclusi | `project`, `folder` |
| `project.file` | lettura | Testo di un file del progetto, fino a 256 KB | `project`, `path` |
| `projects.trust` | modifica | Dichiara fidata o no la cartella di un progetto: se fidata, le sue skill, estensioni e regole sono attive | `project`, `trusted` |
| `integrations.list` | lettura | Applicazioni collegate a Talos | - |
| `integrations.runs` | lettura | Esecuzioni di un'applicazione, passo per passo | `integration` |
| `integrations.remove` | modifica | Toglie un'applicazione dall'elenco con le sue esecuzioni | `integration` |
| `changes.list` | lettura | Ultime 200 modifiche fatte da qui | - |

### Come si comporta

- **Revisione:** dove c'e' `revision`, rimanda quella appena letta. Se nel frattempo qualcun altro ha cambiato i dati ricevi `conflict` e non viene scritto nulla.
- **Regole aziendali:** ogni modifica viene controllata per intero prima di essere salvata; se e' sbagliata il file resta com'era. Si possono scrivere solo se l'account che ha avviato il comando puo' scrivere quel file, altrimenti ricevi `forbidden`. Quelle nel registro di Windows si cambiano solo da li'.
- **Valori segreti:** chiavi, variabili dei server MCP e intestazioni tornano come `<nascosto>`. Rimandando `<nascosto>` il valore resta quello salvato. Un elenco che contiene valori nascosti si rimanda identico oppure si riscrive per intero. Le chiavi della cassaforte non si leggono.
- **Memorie:** `memory.graph` senza `chat` e' il grafo delle memorie del progetto, con `chat` quello di una conversazione. `follow` riprende da solo se la connessione cade. I ricordi delle chat si aggiungono ma non si riscrivono.
- **Plugin:** se servono dipendenze, o per un aggiornamento, la prima risposta e' `conflict` con l'elenco di cosa cambierebbe; si procede ripetendo con `confirm: true`. I cataloghi vietati dalle regole aziendali restano vietati.
- **Progetti:** skill, estensioni e regole di un progetto sono attive solo se la sua cartella e' fidata (`projects.trust`).
- **Quando vale:** regole e permessi subito; impostazioni, server MCP, hook, plugin ed estensioni dal prossimo avvio di Talos.
- **Registro:** ogni modifica, anche rifiutata, finisce in `~/.talos/enterprise/changes.jsonl` senza i contenuti; si legge con `changes.list`.

### Sicurezza

- La chiave di gestione vale quanto l'accesso al computer: chi la ha puo' installare hook, plugin ed estensioni, cioe' eseguire programmi, e leggere le conversazioni. Tienila solo sul server della tua applicazione.
- Talos toglie le due chiavi dall'ambiente dei suoi comandi, hook e server MCP. Un programma dello stesso utente puo' pero' leggere l'ambiente di un altro processo: per regole che l'agente non deve poter toccare, avvia `talos enterprise serve` con un account separato, l'unico che puo' scrivere `managed.json`.
- Se usi Talos dentro lo stesso processo Node della tua applicazione, le due chiavi spariscono da `process.env` al primo avvio: leggile prima e passale tu a `Enterprise`.
- Con un account separato, skill, memorie e regole personali sono quelle di quell'account. Per gestire quelle di chi lavora serve un secondo `serve` avviato dal suo utente.

In altri linguaggi: `POST /api/admin/operations` con `{"operation": "...", ...campi}`, che risponde `{"result": ...}`; `GET /api/admin/operations` per l'elenco; `GET /api/admin/memory/stream?project=...&chat=...&after=...` per i ricordi in diretta (eventi SSE).

## Altri linguaggi

Gli SDK usano `talos --rpc`: una riga JSON per richiesta, protocollo `gobidgroup.talos-rpc` 15. Con la richiesta `capabilities` controlli cosa sa fare la versione installata.

| Richiesta | Campi |
|---|---|
| `integration` | `action`: `register` (`map`), `run_start` (`integration`), `step` (`integration`, `run`, `node`, `state`, e `step` per chiuderlo), `run_end` (`state`) |
| `prompt` | `text`, `literal`: `true` se il testo arriva da un'applicazione (altrimenti `!` e `/` sono comandi) e, per legarlo a un passo, `step`: `{"integration", "run", "node"}` |
| `tool_guard` | `enabled`; poi arrivano eventi `tool_guard_request` |
| `tool_guard_answer` | `requestId`, `allow`, `reason` e, per cambiare gli argomenti, `input` |
| `program_tools` | `tools`: elenco di `name`, `description`, `inputSchema`; poi arrivano eventi `program_tool_request` |
| `program_tool_answer` | `requestId`, `output`, `isError` |
| `archive` | `sessionId` (altrimenti la chat aperta), `archived` |
| `sessions` | `archived`: `true` per avere anche le chat archiviate |

Mappe ed esecuzioni stanno in `~/.talos/integrations`; per ogni integrazione restano le ultime 200 esecuzioni. La forma dei dati e' bloccata da `test/compatibility-fixtures/integration-contract-2026-12-27.json`.
