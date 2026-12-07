"use strict";

(function (root) {
  const SVG = (body) => `<svg viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;
  const ICONS = {
    machine: SVG('<rect x="2.5" y="3" width="11" height="7.5" rx="1.2"/><path d="M1.5 13h13"/>'),
    folder: SVG('<path d="M2 4.5A1.5 1.5 0 0 1 3.5 3h2.6l1.4 1.5h5A1.5 1.5 0 0 1 14 6v5.5a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 2 11.5z"/>'),
    branch: SVG('<circle cx="4.5" cy="3.5" r="1.6"/><circle cx="4.5" cy="12.5" r="1.6"/><circle cx="11.5" cy="5" r="1.6"/><path d="M4.5 5.1v5.8M11.5 6.6c0 2.6-2.2 3.4-5.6 4.4"/>'),
    close: SVG('<path d="M4 4l8 8M12 4l-8 8"/>'),
  };
  const POLL_IDLE_MS = 15000;
  const POLL_BUSY_MS = 4000;
  const LIBRARY_DEBOUNCE_MS = 400;
  const MIN_WIDTH = 760;

  function format(template, values) {
    return String(template || "").replace(/\{(\w+)\}/g, (match, key) => (key in values ? String(values[key]) : match));
  }

  function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = text;
    return node;
  }

  function icon(name) {
    const node = element("span", "env-icon");
    node.innerHTML = ICONS[name];
    return node;
  }

  function branchNote(repo, strings) {
    if (!repo.upstream) return { text: strings.envNoUpstream, tone: "idle" };
    if (repo.ahead) return { text: format(strings.envUnpushed, { n: repo.ahead }), tone: "warn" };
    if (repo.behind) return { text: format(strings.envBehind, { n: repo.behind }), tone: "warn" };
    return { text: format(strings.envSynced, { upstream: repo.upstream }), tone: "ok" };
  }

  function libraryStamp(library) {
    if (!library) return "none";
    return `${library.scratchpad || ""}|${library.omitted || 0}|${(library.items || []).map((item) => `${item.id}:${item.size}:${item.at || 0}`).join(",")}`;
  }

  function splitLibrary(library) {
    const items = library && Array.isArray(library.items) ? library.items : [];
    return { images: items.filter((item) => item.kind === "image" && item.data), files: items.filter((item) => !(item.kind === "image" && item.data)) };
  }

  function create(options) {
    const { vscode, strings, aside, toggle, gallery } = options;
    const sizeLabel = root.TalosGallery ? root.TalosGallery.sizeLabel : (bytes) => `${bytes} B`;
    let environment = null;
    let error = null;
    let busy = false;
    let connected = true;
    let library = null;
    let computerUse = "ask";
    let open = (vscode.getState() || {}).envOpen !== false;
    let lastKey = "";
    let timer = null;
    let libraryTimer = null;

    const visible = () => open && window.innerWidth >= MIN_WIDTH && !document.hidden;

    function request() {
      if (!visible()) return;
      vscode.postMessage({ type: "environment" });
      vscode.postMessage({ type: "library" });
    }

    function refreshLibrary() {
      clearTimeout(libraryTimer);
      libraryTimer = setTimeout(() => {
        if (visible()) vscode.postMessage({ type: "library" });
      }, LIBRARY_DEBOUNCE_MS);
    }

    function schedule() {
      clearTimeout(timer);
      timer = setTimeout(() => {
        request();
        schedule();
      }, busy ? POLL_BUSY_MS : POLL_IDLE_MS);
    }

    function setOpen(value) {
      open = value;
      vscode.setState({ ...(vscode.getState() || {}), envOpen: open });
      aside.hidden = !open;
      toggle.setAttribute("aria-pressed", String(open));
      if (open) request();
    }

    function row(name, title) {
      const node = element("div", "env-row");
      if (title) node.title = title;
      const body = element("span", "env-row-body");
      node.append(icon(name), body);
      return { node, body };
    }

    function sectionHead(title, count) {
      const head = element("div", "env-head");
      const label = element("h2", "env-title", title);
      if (count) label.append(element("span", "env-count", String(count)));
      head.append(label);
      return head;
    }

    function renderEnvironment() {
      const section = element("section", "env-section");
      const head = element("div", "env-head");
      const close = element("button", "icon-button env-close");
      close.type = "button";
      close.title = strings.envClose;
      close.setAttribute("aria-label", strings.envClose);
      close.innerHTML = ICONS.close;
      close.addEventListener("click", () => setOpen(false));
      head.append(element("h2", "env-title", strings.envTitle), close);
      section.append(head);

      const machine = row("machine", busy ? strings.envBusy : connected ? strings.envIdle : strings.envOff);
      machine.body.append(element("span", "env-text", environment ? environment.machine : "\u2026"), element("span", `env-dot ${busy ? "is-live" : connected ? "is-on" : "is-off"}`));
      section.append(machine.node);

      if (!environment) {
        section.append(element("p", "env-note", error || strings.envLoading));
        return section;
      }
      const repo = environment.repo;
      const folder = row("folder", environment.cwd || "");
      if (!environment.cwd) folder.body.append(element("span", "env-text env-muted", strings.envNoFolder));
      else if (repo) folder.body.append(element("span", "env-text env-strong", repo.name), element("span", "env-text env-muted", `\u00b7 ${environment.parent}`));
      else folder.body.append(element("span", "env-text env-mono", environment.cwd));
      section.append(folder.node);

      if (repo) {
        const note = branchNote(repo, strings);
        const branch = row("branch", repo.upstream || "");
        branch.body.append(element("span", "env-text env-mono", repo.branch || strings.envDetached));
        section.append(branch.node);
        const pills = element("div", "env-pills");
        pills.append(element("span", `env-pill tone-${note.tone}`, note.text));
        if (repo.ahead && repo.behind) pills.append(element("span", "env-pill tone-warn", format(strings.envBehind, { n: repo.behind })));
        if (busy) {
          const live = element("span", "env-live");
          live.append(element("span", "env-dot is-live"), document.createTextNode(strings.envLive));
          pills.append(live);
        }
        section.append(pills);
      } else if (environment.cwd) {
        section.append(element("p", "env-note", strings.envNoRepo));
      }
      return section;
    }

    function openItem(list, item) {
      if (gallery && gallery.open(list, list.indexOf(item))) return;
      if (item.path) vscode.postMessage({ type: "openFile", path: item.path });
    }

    function renderLibrary() {
      const section = element("section", "env-section env-block");
      const { images, files } = splitLibrary(library);
      const all = [...images, ...files];
      const head = sectionHead(strings.libTitle, all.length);
      if (library && library.scratchpad) {
        const reveal = element("button", "env-link", strings.libReveal);
        reveal.type = "button";
        reveal.title = library.scratchpad;
        reveal.addEventListener("click", () => vscode.postMessage({ type: "revealFolder", path: library.scratchpad }));
        head.append(reveal);
      }
      section.append(head);
      if (!library) {
        section.append(element("p", "env-note", strings.envLoading));
        return section;
      }
      if (!all.length) {
        section.append(element("p", "env-note", strings.libEmpty));
        return section;
      }
      if (images.length) {
        const grid = element("div", "lib-grid");
        for (const item of images) {
          const tile = element("button", "lib-tile");
          tile.type = "button";
          tile.title = [item.name, item.tool].filter(Boolean).join(" \u00b7 ");
          tile.setAttribute("aria-label", tile.title);
          if (gallery) tile.append(gallery.thumbnail(item));
          if (item.source === "chat") tile.append(element("span", "lib-badge", strings.libFromChat));
          tile.addEventListener("click", () => openItem(all, item));
          grid.append(tile);
        }
        section.append(grid);
      }
      if (files.length) {
        const list = element("div", "lib-list");
        for (const item of files) {
          const entry = element("button", "lib-file");
          entry.type = "button";
          entry.title = item.path || item.name;
          if (gallery) entry.append(gallery.thumbnail(item));
          const text = element("span", "lib-file-text");
          text.append(element("span", "lib-file-name", item.name));
          const meta = [item.language || strings[`libKind_${item.kind}`], sizeLabel(item.size)].filter(Boolean).join(" \u00b7 ");
          text.append(element("span", "lib-file-meta", meta));
          entry.append(text);
          if (typeof item.preview === "string" && item.preview.trim()) entry.append(element("code", "lib-snippet", item.preview.split("\n").find((line) => line.trim()) || ""));
          entry.addEventListener("click", () => openItem(all, item));
          list.append(entry);
        }
        section.append(list);
      }
      if (library.omitted) section.append(element("p", "env-note", format(strings.libOmitted, { n: library.omitted })));
      return section;
    }

    function renderOptions() {
      const section = element("section", "env-section env-block");
      section.append(sectionHead(strings.optTitle));
      const label = element("label", "env-switch");
      const input = element("input");
      input.type = "checkbox";
      input.checked = computerUse === "always";
      input.setAttribute("role", "switch");
      input.setAttribute("aria-label", strings.optComputerUse);
      input.setAttribute("aria-checked", String(input.checked));
      input.addEventListener("change", () => {
        computerUse = input.checked ? "always" : "ask";
        vscode.postMessage({ type: "computerUse", value: computerUse });
        lastKey = "";
        render();
      });
      const text = element("span", "env-switch-text");
      text.append(element("span", "env-switch-title", strings.optComputerUse), element("span", "env-switch-desc", strings.optComputerUseDesc));
      label.append(text, input, element("span", "env-switch-track"));
      section.append(label);
      return section;
    }

    function render() {
      const key = JSON.stringify([environment, error, busy, connected, computerUse, libraryStamp(library)]);
      if (key === lastKey) return;
      lastKey = key;
      const scroll = aside.scrollTop;
      aside.replaceChildren(renderEnvironment(), renderLibrary(), renderOptions());
      aside.scrollTop = scroll;
    }

    toggle.title = strings.envToggle;
    toggle.setAttribute("aria-label", strings.envToggle);
    toggle.addEventListener("click", () => setOpen(!open));
    window.addEventListener("focus", request);
    window.addEventListener("resize", () => {
      if (visible() && (!environment || !library)) request();
    });
    document.addEventListener("visibilitychange", request);
    aside.hidden = !open;
    toggle.setAttribute("aria-pressed", String(open));
    render();
    schedule();

    return {
      start() {
        request();
      },
      update(message) {
        if (message.environment) {
          environment = message.environment;
          error = null;
        } else if (message.error) {
          error = message.error;
        }
        render();
      },
      updateLibrary(next) {
        library = next;
        render();
      },
      refreshLibrary,
      setComputerUse(value) {
        computerUse = value === "always" ? "always" : "ask";
        render();
      },
      setBusy(value) {
        if (value) connected = true;
        if (value === busy) return;
        busy = value;
        render();
        request();
        schedule();
      },
      setConnected(value) {
        connected = value;
        render();
      },
    };
  }

  root.TalosEnvironment = { create, format, branchNote, splitLibrary, libraryStamp };
  if (typeof module === "object" && module.exports) module.exports = root.TalosEnvironment;
})(typeof globalThis !== "undefined" ? globalThis : this);
