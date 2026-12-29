# SDK Rust di Danilov Talos

Usa e gestisce Talos da un programma Rust, a partire dall'app desktop. Fa le stesse richieste degli SDK Python e JavaScript, con lo stesso protocollo (`talos --rpc`). Serve solo il comando `talos` installato.

```toml
talos-sdk = { path = "../../crates/sdk" }
```

## Una richiesta

```rust
let answer = talos_sdk::ask("Riassumi il file relazione.md", Options::default())?;
println!("{}", answer.text);
```

## Una chat

```rust
let talos = Talos::start(Options {
    cwd: Some("/srv/dati".into()),
    on_permission: Some(Box::new(|action, _| match action {
        "write_file" => Permission::Allow,
        _ => Permission::DenyBecause("qui no".into()),
    })),
    ..Options::default()
})?;
talos.ask("Leggi ordini.csv")?;
println!("{}", talos.ask("Quali sono in ritardo?")?.text);
```

- Senza `on_permission` valgono le regole di Talos e le richieste di permesso ricevono un no. Se un controllo si rompe, la risposta e' no.
- `on_tool` ferma o cambia uno strumento, `on_question` risponde alle domande, `program_tools` offre a Talos una tua funzione.
- `ask_with` accetta uno schema JSON per la risposta, immagini, un passo da seguire e `on_event` per vedere il lavoro in diretta.
- `interrupt` ferma il lavoro da un altro thread. Quando `Talos` esce di scena, il processo si chiude.
- `chats`, `history`, `rename`, `archive`, `model`, `set_model`, `commands`, `rewind_points` e `rewind` gestiscono la chat.
- Ogni errore ha un codice: `error.code()`.

Le chiamate aspettano la risposta: in un programma asincrono vanno in un thread a parte, per esempio `tokio::task::spawn_blocking`.

## Gestire Talos

```rust
let server = Server::start(&Options::default())?;
let skills = server.enterprise().call("skills.list", json!({}))?;
```

`Server` avvia un Talos di questo computer con una chiave creata al momento e lo chiude alla fine. Per uno gia' avviato c'e' `Enterprise::new(indirizzo, chiave)`: fuori da questo computer serve https. L'elenco delle operazioni e' in `docs/integrazioni.md`.

## Cosa non c'e' ancora

`App`, `Sources`, `serve` e l'avvio della dashboard, che esistono in Python e JavaScript. I passi di un'applicazione si seguono con `register`, `start_run`, `report_step` ed `end_run`.

## Prove

    cargo test -p talos-sdk --features fixture
    cargo test -p talos-sdk --test live -- --ignored

La seconda usa il Talos di questo repository con `bun`, in una cartella temporanea e con un modello finto.
