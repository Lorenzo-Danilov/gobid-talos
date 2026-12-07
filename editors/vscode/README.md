# GobidGroup Talos

Talos inside VS Code, Cursor and Grok Build: the Talos agent chat lives in the secondary side bar, next to the editor's own agent chat.

## Features

- **Chat** in the secondary side bar, or in an editor tab with *Talos: Open Talos in a new tab*.
- **Permissions in the chat**: every command or edit that needs approval shows *Allow* and *Deny*.
- **Sessions** view in the activity bar: click a session to resume it.
- **Selection**: *Add selection to Talos chat* (`Ctrl+Alt+K`) and *Ask Talos about the selection* from the editor context menu.
- `Ctrl+Alt+T` opens the chat, `Esc` in the composer stops the current turn.

## Requirements

The `talos` command must be installed where the workspace runs. With WSL or Remote SSH the extension runs on the remote side, so `talos` must be installed there. If it is not on `PATH`, set `talos.command`.

## How it works

The extension starts `talos --rpc` in the workspace folder and talks to it with the `gobidgroup.talos-rpc` protocol (JSON per line, version 3). Every Talos feature (models, tools, memory, plugins, MCP, skills) comes from your Talos installation and configuration.

## Settings

| Setting | Default | Description |
|---|---|---|
| `talos.command` | `talos` | Path or name of the executable |
| `talos.model` | empty | Model passed with `--model` |
| `talos.permissionMode` | `interactive` | `interactive`, `auto` or `bypass` (`--yolo`) |
| `talos.extraArgs` | `[]` | Extra arguments for `talos --rpc` |
| `talos.environmentVariables` | `{}` | Environment for the Talos process |

## Build

```sh
npm run package:vscode
```

The package is written to `dist/vsix/`. Install it with *Extensions: Install from VSIX...*.

https://gobidgroup.com
