"use strict";

const vscode = require("vscode");
const path = require("node:path");
const { TalosRpcClient, collectRequest } = require("./src/rpc-client.js");
const { ChatSession, permissionModeFor, computerUseFor } = require("./src/chat-session.js");
const { resolveTalosCommand, buildTalosArgs, buildTalosEnv } = require("./src/launch.js");
const { messagesFor, languageOf } = require("./src/i18n.js");
const { renderChatHtml } = require("./src/webview-html.js");
const { sessionItems } = require("./src/sessions.js");
const { readEnvironment } = require("./src/environment.js");

const PANEL_TYPE = "talos.chatPanel";
let extensionDir = null;

function readSettings() {
  const config = vscode.workspace.getConfiguration("talos");
  return {
    command: config.get("command", "talos"),
    model: config.get("model", ""),
    computerUse: computerUseFor(config.get("computerUse", "ask")),
    permissionMode: config.get("permissionMode", "interactive"),
    extraArgs: config.get("extraArgs", []),
    environmentVariables: config.get("environmentVariables", {}),
  };
}

function workspaceCwd() {
  const editor = vscode.window.activeTextEditor;
  const folder = editor ? vscode.workspace.getWorkspaceFolder(editor.document.uri) : undefined;
  const chosen = folder || (vscode.workspace.workspaceFolders || [])[0];
  return chosen && chosen.uri.scheme === "file" ? chosen.uri.fsPath : null;
}

function createClient(strings, sessionId, continueLast) {
  const settings = readSettings();
  const cwd = workspaceCwd();
  if (!cwd) throw new Error(strings.noWorkspace);
  const env = buildTalosEnv(process.env, settings.environmentVariables);
  const command = resolveTalosCommand(settings.command, env, { extensionDir });
  if (!command) throw new Error(strings.notFound);
  return new TalosRpcClient({ command, args: buildTalosArgs(settings, sessionId, continueLast), cwd, env });
}

class ChatHost {
  constructor(context, webview, strings, sessionId) {
    this.webview = webview;
    this.strings = strings;
    this.session = new ChatSession({
      createClient: (sessionId, continueLast) => createClient(strings, sessionId, continueLast),
      post: (message) => void webview.postMessage(message),
      permissionMode: permissionModeFor(readSettings().permissionMode),
      computerUse: readSettings().computerUse,
      sessionId,
    });
    const media = vscode.Uri.joinPath(context.extensionUri, "media");
    webview.options = { enableScripts: true, localResourceRoots: [media] };
    const settings = readSettings();
    const cwd = workspaceCwd();
    webview.html = renderChatHtml({
      cspSource: webview.cspSource,
      language: languageOf(vscode.env.language),
      strings,
      workspace: cwd ? path.basename(cwd) : "",
      mode: permissionModeFor(settings.permissionMode),
      model: settings.model,
      logoUri: webview.asWebviewUri(vscode.Uri.joinPath(media, "gobid-logo.js")).toString(),
      styleUri: webview.asWebviewUri(vscode.Uri.joinPath(media, "chat.css")).toString(),
      markdownUri: webview.asWebviewUri(vscode.Uri.joinPath(media, "markdown.js")).toString(),
      slashUri: webview.asWebviewUri(vscode.Uri.joinPath(media, "slash.js")).toString(),
      galleryUri: webview.asWebviewUri(vscode.Uri.joinPath(media, "gallery.js")).toString(),
      environmentUri: webview.asWebviewUri(vscode.Uri.joinPath(media, "environment.js")).toString(),
      modPaneUri: webview.asWebviewUri(vscode.Uri.joinPath(media, "mod-pane.js")).toString(),
      scriptUri: webview.asWebviewUri(vscode.Uri.joinPath(media, "chat.js")).toString(),
    });
    this.subscription = webview.onDidReceiveMessage((message) => this.receive(message));
  }

  receive(message) {
    if (message && message.type === "copy") {
      if (typeof message.text === "string") void vscode.env.clipboard.writeText(message.text);
      return;
    }
    if (message && message.type === "ready") {
      if (this.session.sessionId) void this.webview.postMessage({ type: "cleared", sessionId: this.session.sessionId });
      this.session.postBusy();
      this.session.postPermissions();
      this.session.postComputerUse();
      this.run(() => this.session.connect());
      return;
    }
    if (message && message.type === "computerUse") {
      if (message.value === "always" || message.value === "ask") {
        void vscode.workspace.getConfiguration("talos").update("computerUse", message.value, vscode.ConfigurationTarget.Global).then(undefined, () => undefined);
      }
      this.run(() => this.session.handleMessage(message));
      return;
    }
    if (message && message.type === "openFile") {
      if (this.session.ownsLibraryPath(message.path)) void vscode.commands.executeCommand("vscode.open", vscode.Uri.file(message.path)).then(undefined, () => undefined);
      return;
    }
    if (message && message.type === "revealFolder") {
      if (this.session.scratchpad && message.path === this.session.scratchpad) void vscode.commands.executeCommand("revealFileInOS", vscode.Uri.file(message.path)).then(undefined, () => undefined);
      return;
    }
    if (message && message.type === "attach") {
      void this.attachFiles();
      return;
    }
    if (message && message.type === "mentionFile") {
      void this.mentionFile();
      return;
    }
    if (message && message.type === "askRename") {
      void this.askRename(typeof message.current === "string" ? message.current : "");
      return;
    }
    if (message && message.type === "environment") {
      void this.postEnvironment();
      return;
    }
    this.run(() => this.session.handleMessage(message));
  }

  async postEnvironment() {
    if (this.environmentPending) return;
    this.environmentPending = true;
    try {
      const environment = await readEnvironment(workspaceCwd());
      void this.webview.postMessage({ type: "environment", environment });
    } catch (error) {
      void this.webview.postMessage({ type: "environment", error: error.message });
    } finally {
      this.environmentPending = false;
    }
  }


  mentionPath(uri) {
    const cwd = workspaceCwd();
    const relative = cwd ? path.relative(cwd, uri.fsPath) : "";
    const shown = relative && !relative.startsWith("..") && !path.isAbsolute(relative) ? relative : uri.fsPath;
    return `@${shown.split(path.sep).join("/")}`;
  }

  async attachFiles() {
    const cwd = workspaceCwd();
    const picked = await vscode.window.showOpenDialog({
      canSelectMany: true,
      canSelectFiles: true,
      canSelectFolders: false,
      openLabel: this.strings.attachLabel,
      ...(cwd ? { defaultUri: vscode.Uri.file(cwd) } : {}),
    });
    if (!picked || !picked.length) return;
    void this.webview.postMessage({ type: "mention", text: picked.map((uri) => this.mentionPath(uri)).join(" ") });
  }

  async mentionFile() {
    const files = await vscode.workspace.findFiles("**/*", "**/{node_modules,.git,dist,out,build,.next}/**", 5000);
    const items = files
      .map((uri) => ({ uri, label: vscode.workspace.asRelativePath(uri, false) }))
      .sort((a, b) => a.label.localeCompare(b.label));
    const picked = await vscode.window.showQuickPick(items, { placeHolder: this.strings.mentionPlaceholder, matchOnDescription: true, canPickMany: true });
    if (!picked || !picked.length) return;
    void this.webview.postMessage({ type: "mention", text: picked.map((item) => this.mentionPath(item.uri)).join(" ") });
  }

  async askRename(current) {
    const name = await vscode.window.showInputBox({ prompt: this.strings.renamePrompt, value: current, placeHolder: this.strings.renamePlaceholder });
    if (name && name.trim()) this.run(() => this.session.handleMessage({ type: "rename", name }));
  }

  run(action) {
    try {
      action();
    } catch (error) {
      void this.webview.postMessage({ type: "notice", level: "error", text: error.message });
    }
  }

  insert(text) {
    void this.webview.postMessage({ type: "insert", text });
  }


  dispose() {
    this.subscription.dispose();
    this.session.dispose();
  }
}

class SessionsProvider {
  constructor(strings) {
    this.strings = strings;
    this.emitter = new vscode.EventEmitter();
    this.onDidChangeTreeData = this.emitter.event;
  }

  refresh() {
    this.emitter.fire();
  }

  getTreeItem(item) {
    return item;
  }

  async getChildren() {
    let client = null;
    try {
      client = createClient(this.strings, null, false);
      const events = await collectRequest(client, "sessions", {}, 30000);
      const found = events.find((event) => event.type === "sessions");
      const items = sessionItems(found ? found.sessions : [], Date.now(), this.strings);
      if (!items.length) return [new vscode.TreeItem(this.strings.noSessions)];
      return items.map((entry) => {
        const item = new vscode.TreeItem(entry.label);
        item.description = entry.description;
        item.tooltip = entry.tooltip;
        item.iconPath = new vscode.ThemeIcon("comment-discussion");
        item.command = { command: "talos.resumeSession", title: entry.label, arguments: [entry.id] };
        return item;
      });
    } catch (error) {
      return [new vscode.TreeItem(`${this.strings.sessionsError}: ${error.message}`)];
    } finally {
      if (client) client.stop();
    }
  }
}

function activate(context) {
  extensionDir = context.extensionPath;
  const strings = messagesFor(vscode.env.language);
  const hosts = new Map();
  let lastPanel = null;
  const media = vscode.Uri.joinPath(context.extensionUri, "media");

  const adopt = (panel, sessionId) => {
    panel.iconPath = vscode.Uri.joinPath(media, "talos.svg");
    const host = new ChatHost(context, panel.webview, strings, sessionId);
    hosts.set(panel, host);
    lastPanel = panel;
    panel.onDidChangeViewState(() => {
      if (panel.active) lastPanel = panel;
    });
    panel.onDidDispose(() => {
      host.dispose();
      hosts.delete(panel);
      if (lastPanel === panel) lastPanel = [...hosts.keys()].at(-1) || null;
    });
    return host;
  };

  const openPanel = (sessionId) => {
    const panel = vscode.window.createWebviewPanel(
      PANEL_TYPE,
      strings.title,
      { viewColumn: vscode.ViewColumn.Beside, preserveFocus: false },
      { enableScripts: true, retainContextWhenHidden: true, localResourceRoots: [media] },
    );
    return adopt(panel, sessionId || null);
  };

  const focusChat = () => {
    if (lastPanel && hosts.has(lastPanel)) {
      lastPanel.reveal(lastPanel.viewColumn, false);
      return hosts.get(lastPanel);
    }
    return openPanel(null);
  };

  context.subscriptions.push(
    vscode.window.registerWebviewViewProvider(
      "talos.chatView",
      {
        resolveWebviewView(view) {
          const host = new ChatHost(context, view.webview, strings, null);
          view.onDidDispose(() => host.dispose());
        },
      },
      { webviewOptions: { retainContextWhenHidden: true } },
    ),
  );

  context.subscriptions.push(
    vscode.window.registerWebviewPanelSerializer(PANEL_TYPE, {
      async deserializeWebviewPanel(panel) {
        adopt(panel, null);
      },
    }),
  );

  const sessions = new SessionsProvider(strings);
  context.subscriptions.push(vscode.window.registerTreeDataProvider("talos.sessionsView", sessions));

  const status = vscode.window.createStatusBarItem("talos.status", vscode.StatusBarAlignment.Right, 100);
  status.name = strings.title;
  status.text = "$(sparkle) Talos";
  status.tooltip = strings.openChat;
  status.command = "talos.focus";
  status.show();
  context.subscriptions.push(status);

  const selectionText = () => {
    const editor = vscode.window.activeTextEditor;
    if (!editor || editor.selection.isEmpty) return null;
    const document = editor.document;
    const relative = vscode.workspace.asRelativePath(document.uri, false);
    const start = editor.selection.start.line + 1;
    const end = editor.selection.end.line + 1;
    const language = document.languageId || "";
    const code = document.getText(editor.selection);
    return `${relative}:${start}-${end}\n\`\`\`${language}\n${code}\n\`\`\``;
  };

  context.subscriptions.push(
    vscode.commands.registerCommand("talos.focus", () => focusChat()),
    vscode.commands.registerCommand("talos.newConversation", () => openPanel(null)),
    vscode.commands.registerCommand("talos.openInNewWindow", async () => {
      focusChat();
      await vscode.commands.executeCommand("workbench.action.moveEditorToNewWindow");
    }),
    vscode.commands.registerCommand("talos.abort", () => {
      for (const host of hosts.values()) host.session.handleMessage({ type: "abort" });
    }),
    vscode.commands.registerCommand("talos.addSelection", () => {
      const text = selectionText();
      if (text) focusChat().insert(text);
    }),
    vscode.commands.registerCommand("talos.askAboutSelection", () => {
      const text = selectionText();
      if (text) focusChat().session.handleMessage({ type: "prompt", text: `${strings.selectionPrompt}:\n${text}` });
    }),
    vscode.commands.registerCommand("talos.refreshSessions", () => sessions.refresh()),
    vscode.commands.registerCommand("talos.resumeSession", (sessionId) => {
      if (typeof sessionId === "string" && sessionId) openPanel(sessionId);
    }),
    { dispose: () => [...hosts.values()].forEach((host) => host.dispose()) },
  );
}

function deactivate() {}

module.exports = { activate, deactivate };
