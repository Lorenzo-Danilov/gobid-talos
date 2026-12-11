"use strict";

(function (root) {
  const COLOR = /^#[0-9a-f]{3,8}$/i;
  const SVG_URI = /^data:image\/svg\+xml;base64,[A-Za-z0-9+/=]+$/;

  function create(options) {
    const doc = options.document;
    const panes = new Map();

    function element(tag, className) {
      const node = doc.createElement(tag);
      if (className) node.className = className;
      return node;
    }

    function draw(node, paneId) {
      if (typeof node === "string") return doc.createTextNode(node);
      const props = node.p || {};
      const children = () => (node.c || []).map((child) => draw(child, paneId));
      const send = (kind, value) => options.post({ type: "ui_pane_event", paneId, kind, key: String(props.key || ""), value });
      switch (node.t) {
        case "Box": {
          const box = element("div", "mod-box");
          if (props.flexDirection === "row") box.classList.add("mod-row");
          if (typeof props.gap === "number") box.style.gap = Math.min(8, props.gap) * 4 + "px";
          if (typeof props.borderStyle === "string" && props.borderStyle !== "none") box.classList.add("mod-border");
          if (typeof props.backgroundColor === "string" && COLOR.test(props.backgroundColor)) box.style.background = props.backgroundColor;
          box.append(...children());
          return box;
        }
        case "Text": {
          const text = element("span", "mod-text");
          if (props.bold) text.classList.add("mod-bold");
          if (props.italic) text.classList.add("mod-italic");
          if (props.dimColor) text.classList.add("mod-dim");
          if (typeof props.color === "string" && COLOR.test(props.color)) text.style.color = props.color;
          text.append(...children());
          return text;
        }
        case "Button": {
          const button = element("button", "mod-button");
          button.type = "button";
          button.textContent = String(props.label ?? "");
          button.disabled = props.isDisabled === true || !props.onPress;
          button.addEventListener("click", () => send("press"));
          return button;
        }
        case "Input": {
          const label = element("label", "mod-input");
          if (props.label) label.append(String(props.label));
          const input = element("input");
          input.value = String(props.value ?? "");
          if (props.placeholder) input.placeholder = String(props.placeholder);
          input.addEventListener("change", () => send("input", input.value));
          label.append(input);
          return label;
        }
        case "Select": {
          const label = element("label", "mod-select");
          if (props.label) label.append(String(props.label));
          const select = element("select");
          for (const option of Array.isArray(props.options) ? props.options : []) {
            const item = element("option");
            item.value = String(option && option.value);
            item.textContent = String(option && (option.label ?? option.value));
            item.selected = option && option.value === props.value;
            select.append(item);
          }
          select.addEventListener("change", () => {
            const options = Array.isArray(props.options) ? props.options : [];
            const picked = options.find((option) => String(option && option.value) === select.value);
            send("select", picked ? picked.value : select.value);
          });
          label.append(select);
          return label;
        }
        case "Progress": {
          const bar = element("progress", "mod-progress");
          if (typeof props.value === "number") { bar.max = 1; bar.value = Math.max(0, Math.min(1, props.value)); }
          return bar;
        }
        case "Code":
        case "Markdown": {
          const block = element("pre", node.t === "Code" ? "mod-code" : "mod-markdown");
          block.textContent = typeof props.source === "string" ? props.source : typeof props.code === "string" ? props.code : "";
          block.append(...children());
          return block;
        }
        case "Link": {
          const link = element("span", "mod-link");
          link.append(...children());
          if (!link.textContent && props.url) link.textContent = String(props.url);
          return link;
        }
        case "Svg": {
          if (typeof props.src !== "string" || !SVG_URI.test(props.src)) {
            const missing = element("span", "mod-dim");
            missing.textContent = String(props.alt || "");
            return missing;
          }
          const image = element("img", "mod-svg");
          image.src = props.src;
          image.alt = String(props.alt || "");
          if (typeof props.width === "number") image.width = Math.min(2000, props.width);
          if (typeof props.height === "number") image.height = Math.min(2000, props.height);
          return image;
        }
        case "Fragment": {
          const fragment = doc.createDocumentFragment();
          fragment.append(...children());
          return fragment;
        }
        default: {
          const other = element("span", "mod-text");
          other.append(...children());
          return other;
        }
      }
    }

    function open(id, title) {
      close(id);
      const frame = element("section", "mod-pane");
      frame.dataset.paneId = id;
      const header = element("header", "mod-pane-header");
      const name = element("span", "mod-pane-title");
      name.textContent = String(title || id);
      const shut = element("button", "mod-pane-close");
      shut.type = "button";
      shut.textContent = "\u00d7";
      shut.title = options.closeLabel || "Close";
      shut.setAttribute("aria-label", options.closeLabel || "Close");
      shut.addEventListener("click", () => options.post({ type: "ui_pane_event", paneId: id, kind: "close", key: "" }));
      const body = element("div", "mod-pane-body");
      header.append(name, shut);
      frame.append(header, body);
      options.container.append(frame);
      panes.set(id, { frame, body });
    }

    function render(id, tree, error) {
      const pane = panes.get(id);
      if (!pane) return;
      pane.body.replaceChildren(...(Array.isArray(tree) ? tree : []).map((node) => draw(node, id)));
      if (error) {
        const fault = element("div", "mod-error");
        fault.textContent = String(error);
        pane.body.append(fault);
      }
    }

    function close(id) {
      const pane = panes.get(id);
      if (!pane) return;
      pane.frame.remove();
      panes.delete(id);
    }

    function handle(event) {
      if (event.type === "ui_pane_open") { open(event.id, event.title); return true; }
      if (event.type === "ui_pane") { render(event.id, event.tree, event.error); return true; }
      if (event.type === "ui_pane_close") { close(event.id); return true; }
      return false;
    }

    return { handle, open, render, close, get count() { return panes.size; } };
  }

  root.TalosModPane = { create };
  if (typeof module === "object" && module.exports) module.exports = root.TalosModPane;
})(typeof globalThis !== "undefined" ? globalThis : this);
