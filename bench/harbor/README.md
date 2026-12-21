# Talos su Harbor

Agente personalizzato per [Harbor](https://github.com/laude-institute/harbor): esegue Terminal-Bench e gli altri dataset di Harbor con Talos, come gli agenti `claude-code` e `opencode` gia' inclusi.

L'adattatore copia nel container il binario nativo (`npm run build:native`, oppure `TALOS_HARBOR_BINARY`) e lancia `talos -p` con permessi completi. Le credenziali arrivano dall'ambiente del processo Harbor, mai dalla riga di comando:

- `CLAUDE_CODE_OAUTH_TOKEN` (abbonamento Claude, creato con `claude setup-token`): modello `claude-code/<id>`;
- altrimenti `ANTHROPIC_API_KEY`: modello `anthropic/<id>`.

```sh
PYTHONPATH=bench/harbor harbor run -d terminal-bench@2.0 -a talos_agent:Talos -m anthropic/claude-opus-5-5 -l 10
TALOS_EFFORT=high PYTHONPATH=bench/harbor harbor run -d terminal-bench@2.0 -a talos_agent:Talos -m anthropic/claude-opus-5-6 -l 10
harbor run -d terminal-bench@2.0 -a claude-code -m anthropic/claude-opus-5-5 -l 10 --ae CLAUDE_FORCE_OAUTH=1
```

`TALOS_EFFORT` (`low`, `medium`, `high`, `xhigh`, `max`) imposta quanto ragiona il modello; senza, vale il valore predefinito del modello.
