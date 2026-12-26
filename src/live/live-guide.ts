export const LIVE_GUIDE_URI = "talos://guide";

export const LIVE_GUIDE = `# GobidGroup Talos from Claude

Talos is a coding agent that runs in the user's terminal. This MCP server drives the Talos terminals that are open on this machine.
Everything you do appears live in the terminal and in the Talos live view: the user always sees what you type and what Talos answers.

## First steps
1. Call talos_show once: it opens the live view inside this chat and keeps updating by itself.
2. Everything frequent goes through one tool, talos, with an action:
   - state: folder, model, permission mode, tabs, the tab on screen, panelOpen and waitingForUser. screen=true adds the terminal screen.
   - screen: plain text of the terminal, open panels included.
   - send: types text (a message or a slash command) into a tab exactly as the user would. By default it waits for the end of the turn and returns the reply; finished=false means it is still running: call action=wait.
     A slash command returns the settled screen at once (lines, panelOpen, waitingForUser): if it opened a panel you already see it, no extra call needed.
   - keys: presses keys and returns the screen once it has settled (no change for about 120 ms, at most about 1 s), with panelOpen and waitingForUser.
   - models: current model, effort and the available models. screen=true adds the screen.
   - read: latest messages of a tab (limit, default 20). wait: waits for a tab (or any tab) to finish. switch: shows a tab. stop: interrupts a turn.
3. talos_instances lists the open terminals. Pass instance (id, id prefix or folder name) when more than one is open; otherwise the most recent one is used.
4. Turn ends are also pushed as notifications/message with event=turn_end.

## Tabs and sessions
- Tabs: main is the main chat, chat:<id> are parallel chats, other ids are sub agents. A tab can be given by id, number 1-9 or title.
- talos action=switch shows a tab, talos_new_chat opens a parallel chat, talos_close_tab closes one (the saved session stays resumable).
- talos_saved_sessions and talos_resume reopen past conversations of the folder.

## Everything the interface can do
Any slash command works through talos action=send, exactly like in the terminal. talos_commands lists them. Useful ones:
- /model <provider/model> and /effort <level> change the model directly; /model alone opens the picker panel.
- /import [codex|antigravity|cursor|claude|talos] imports conversations from other assistants or a file saved with /export json; /skills imports skills.
- /plugins, /extensions, /mcp, /skills, /workflow manage extensions, plugins, MCP servers, skills and workflows.
- /memory shows the project memory; talos_memories lists and reads memories directly.
- /voult opens the project vault panel: the user types secret values in the terminal. talos_vault lists only the names, never values.
- /theme, /agents, /chat, /compact and the others behave as in the terminal.

## Panels
- A slash command that opens a panel returns panelOpen=true and the panel on screen. Drive it with talos action=keys (up, down, enter, escape, tab, characters): each call returns the updated screen.
- While panelOpen is true action=send is refused: choose with keys or close the panel with keys ["escape"] first.

## Limits kept for the user's safety
- Permission prompts, questions of Talos and secret inputs are answered only by the user in the terminal: while waitingForUser is true keys and send are refused. Tell the user to look at the terminal.
- Shell input (! or >) and /permissions, /sandbox are refused: the permission mode and the sandbox are chosen by the user.
- Secret values are never returned.

## Setup
Claude Desktop configuration (claude_desktop_config.json; with the Microsoft Store app it is %LOCALAPPDATA%\\Claude-Data\\claude_<id>\\claude_desktop_config.json, reached from Settings > Developer > Edit config). Quit Claude Desktop completely and reopen it after editing:
\`\`\`json
{ "mcpServers": { "talos": { "command": "talos", "args": ["mcp"] } } }
\`\`\`
If Talos runs inside WSL and Claude Desktop on Windows:
\`\`\`json
{ "mcpServers": { "talos": { "command": "wsl.exe", "args": ["-e", "bash", "-lc", "talos mcp"] } } }
\`\`\`
Then start talos in a project folder: it is reachable as soon as it opens. TALOS_LIVE=0 disables the control channel.
`;
