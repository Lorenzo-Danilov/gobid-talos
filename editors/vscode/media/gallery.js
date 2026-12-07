"use strict";

(function (root) {
  const SVG = (body) => `<svg viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;
  const ICONS = {
    prev: SVG('<path d="M10 3.5 5.5 8l4.5 4.5"/>'),
    next: SVG('<path d="M6 3.5 10.5 8 6 12.5"/>'),
    close: SVG('<path d="M4 4l8 8M12 4l-8 8"/>'),
    script: SVG('<path d="M5.5 5 2.5 8l3 3M10.5 5l3 3-3 3"/>'),
    text: SVG('<path d="M4 2.5h5.5L12 5v8.5H4z"/><path d="M6 8h4M6 10.5h4"/>'),
    file: SVG('<path d="M4 2.5h5.5L12 5v8.5H4z"/><path d="M9.5 2.5V5H12"/>'),
  };

  function dataUrl(item) {
    return item && item.data && item.mime ? `data:${item.mime};base64,${item.data}` : "";
  }

  function format(template, values) {
    return String(template || "").replace(/\{(\w+)\}/g, (match, key) => (key in values ? String(values[key]) : match));
  }

  function sizeLabel(bytes) {
    if (!Number.isFinite(bytes)) return "";
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10240 ? 1 : 0)} KB`;
    return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  }

  function viewable(item) {
    return Boolean(item && ((item.kind === "image" && item.data) || typeof item.preview === "string"));
  }

  function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = text;
    return node;
  }

  function iconButton(name, label, className) {
    const button = element("button", `gallery-button ${className || ""}`.trim());
    button.type = "button";
    button.title = label;
    button.setAttribute("aria-label", label);
    button.innerHTML = ICONS[name];
    return button;
  }

  function thumbnail(item) {
    if (item.kind === "image" && item.data) {
      const img = element("img", "gallery-thumb-img");
      img.alt = item.name || "";
      img.loading = "lazy";
      img.decoding = "async";
      img.src = dataUrl(item);
      return img;
    }
    const icon = element("span", `gallery-thumb-icon kind-${item.kind}`);
    icon.innerHTML = ICONS[item.kind] || ICONS.file;
    return icon;
  }

  function create(options) {
    const strings = options.strings || {};
    let overlay = null;
    let items = [];
    let index = 0;
    let returnFocus = null;

    function close() {
      if (!overlay) return;
      overlay.remove();
      overlay = null;
      document.removeEventListener("keydown", onKey, true);
      if (returnFocus && typeof returnFocus.focus === "function") returnFocus.focus();
    }

    function move(step) {
      if (items.length < 2) return;
      index = (index + step + items.length) % items.length;
      render();
    }

    function onKey(event) {
      if (!overlay) return;
      if (event.key === "Escape") close();
      else if (event.key === "ArrowLeft") move(-1);
      else if (event.key === "ArrowRight") move(1);
      else return;
      event.preventDefault();
      event.stopPropagation();
    }

    function stage(item) {
      const body = element("div", "gallery-stage");
      if (item.kind === "image" && item.data) {
        const img = element("img", "gallery-image");
        img.alt = item.name || "";
        img.src = dataUrl(item);
        body.append(img);
        return body;
      }
      if (typeof item.preview === "string") {
        const pre = element("pre", "gallery-code tv-scroll");
        const code = element("code", item.language ? `language-${item.language}` : "", item.preview);
        pre.append(code);
        body.append(pre);
        if (item.truncated) body.append(element("p", "gallery-note", strings.galleryTruncated));
        return body;
      }
      body.append(element("p", "gallery-note", strings.galleryNoPreview));
      return body;
    }

    function render() {
      const item = items[index];
      const head = element("div", "gallery-head");
      const title = element("div", "gallery-title");
      title.append(element("span", "gallery-name", item.name || ""));
      const meta = [item.tool, sizeLabel(item.size), items.length > 1 ? format(strings.galleryCounter, { n: index + 1, total: items.length }) : ""].filter(Boolean).join(" \u00b7 ");
      if (meta) title.append(element("span", "gallery-meta", meta));
      const closeButton = iconButton("close", strings.galleryClose);
      closeButton.addEventListener("click", close);
      head.append(title);
      if (item.path && options.onOpenFile) {
        const open = element("button", "gallery-text-button", strings.galleryOpen);
        open.type = "button";
        open.addEventListener("click", () => options.onOpenFile(item));
        head.append(open);
      }
      head.append(closeButton);

      const middle = element("div", "gallery-middle");
      const prev = iconButton("prev", strings.galleryPrev, "gallery-nav");
      const next = iconButton("next", strings.galleryNext, "gallery-nav");
      prev.hidden = next.hidden = items.length < 2;
      prev.addEventListener("click", () => move(-1));
      next.addEventListener("click", () => move(1));
      middle.append(prev, stage(item), next);

      const strip = element("div", "gallery-strip tv-scroll");
      strip.hidden = items.length < 2;
      items.forEach((entry, position) => {
        const thumb = element("button", `gallery-thumb${position === index ? " is-active" : ""}`);
        thumb.type = "button";
        thumb.title = entry.name || "";
        thumb.setAttribute("aria-label", entry.name || "");
        thumb.append(thumbnail(entry));
        thumb.addEventListener("click", () => {
          index = position;
          render();
        });
        strip.append(thumb);
      });

      const dialog = element("div", "gallery-dialog");
      dialog.setAttribute("role", "dialog");
      dialog.setAttribute("aria-modal", "true");
      dialog.setAttribute("aria-label", item.name || strings.galleryTitle || "");
      dialog.append(head, middle, strip);
      overlay.replaceChildren(dialog);
      const active = strip.querySelector(".is-active");
      if (active && typeof active.scrollIntoView === "function") active.scrollIntoView({ block: "nearest", inline: "nearest" });
      closeButton.focus();
    }

    function open(list, start) {
      const usable = (Array.isArray(list) ? list : []).filter(viewable);
      if (!usable.length) return false;
      const target = list[start];
      items = usable;
      index = Math.max(0, usable.indexOf(target));
      if (!overlay) {
        returnFocus = document.activeElement;
        overlay = element("div", "gallery-overlay");
        overlay.addEventListener("click", (event) => {
          if (event.target === overlay) close();
        });
        document.body.append(overlay);
        document.addEventListener("keydown", onKey, true);
      }
      render();
      return true;
    }

    function strip(images, className) {
      const node = element("div", `media-strip ${className || ""}`.trim());
      images.forEach((image, position) => {
        const button = element("button", "media-thumb");
        button.type = "button";
        button.title = image.name || strings.galleryImage || "";
        button.setAttribute("aria-label", button.title);
        button.append(thumbnail({ ...image, kind: "image" }));
        button.addEventListener("click", () => open(images.map((entry) => ({ ...entry, kind: "image" })), position));
        node.append(button);
      });
      return node;
    }

    return { open, close, strip, thumbnail, get isOpen() { return Boolean(overlay); } };
  }

  root.TalosGallery = { create, dataUrl, sizeLabel, viewable, format };
  if (typeof module === "object" && module.exports) module.exports = root.TalosGallery;
})(typeof globalThis !== "undefined" ? globalThis : this);
