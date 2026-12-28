# SDK Python di GobidGroup Talos

Usa Talos in qualsiasi script, servizio o flusso Python. Nessuna dipendenza: serve solo il comando `talos` installato.

    pip install ./packages/python

```python
import talos

print(talos.ask("Riassumi il file relazione.md").text)
```

Per gestire Talos dalla tua applicazione (regole, skill, strumenti, plugin, memorie) avvia `talos enterprise serve` con `TALOS_BACKEND_MANAGE_TOKEN`:

```python
azienda = talos.Enterprise()
print(azienda.call("tools.list"))
```

Con `Sources` usi uno o piu' Talos senza avviarli a mano e apri la dashboard:

```python
with talos.Sources([{"name": "Portatile"}, {"name": "Prove", "home": "/srv/talos-prove"}]) as fonti:
    print(fonti.call_all("skills.list"))
    input(fonti.dashboard().url)
```

La guida completa, con esempi ed endpoint, e' in `docs/integrazioni.md`.
