"use strict";

(function (root) {
  function escapeHtml(text) {
    return String(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }

  const SECRET_MARK = /&lt;vault:redacted&gt;|&lt;segreto: (?:(?!&lt;|&gt;)[^\n]){1,160}&gt;|&lt;chiave privata(?:(?!&lt;|&gt;)[^\n]){0,160}&gt;|&lt;riga nascosta&gt;/g;

  function markSecrets(html) {
    return String(html).replace(SECRET_MARK, (match) => `<span class="secret-mark">${match}</span>`);
  }

  function inline(text) {
    const codes = [];
    const marked = String(text).replace(/`([^`\n]+)`/g, (match, code) => {
      codes.push(`<code>${escapeHtml(code)}</code>`);
      return `\u0000${codes.length - 1}\u0000`;
    });
    return markSecrets(escapeHtml(marked))
      .replace(/\*\*\s*([^*\n]+?)\s*\*\*/g, "<strong>$1</strong>")
      .replace(/__([^_\n]+)__/g, "<strong>$1</strong>")
      .replace(/(^|[^*\w])\*([^*\s][^*\n]*?)\*(?!\*)/g, "$1<em>$2</em>")
      .replace(/~~([^~\n]+)~~/g, "<del>$1</del>")
      .replace(/\[([^\]\n]+)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2">$1</a>')
      .replace(/\[([^\]\n]+)\]\(([^)\s]+)\)/g, "$1")
      .replace(/\u0000(\d+)\u0000/g, (match, index) => codes[Number(index)]);
  }

  function renderMarkdown(source) {
    const lines = String(source).replace(/\r\n/g, "\n").split("\n");
    const out = [];
    let paragraph = [];
    let list = null;
    let fence = null;
    let fenceLang = "";
    const closeParagraph = () => {
      if (paragraph.length) out.push(`<p>${paragraph.map(inline).join("<br>")}</p>`);
      paragraph = [];
    };
    const closeList = () => {
      if (list) out.push(`<${list.tag}>${list.items.map((item) => `<li>${inline(item)}</li>`).join("")}</${list.tag}>`);
      list = null;
    };
    const isRow = (value) => /^\s*\|.*\|\s*$/.test(value || "");
    const isSeparator = (value) => /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)+\|?\s*$/.test(value || "");
    const cells = (value) => value.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((cell) => cell.trim());
    for (let index = 0; index < lines.length; index += 1) {
      const line = lines[index];
      if (!fence && isRow(line) && isSeparator(lines[index + 1])) {
        closeParagraph();
        closeList();
        const head = cells(line).map((cell) => `<th>${inline(cell)}</th>`).join("");
        const rows = [];
        index += 2;
        while (index < lines.length && isRow(lines[index])) {
          rows.push(`<tr>${cells(lines[index]).map((cell) => `<td>${inline(cell)}</td>`).join("")}</tr>`);
          index += 1;
        }
        index -= 1;
        out.push(`<div class="tv-table"><table><thead><tr>${head}</tr></thead><tbody>${rows.join("")}</tbody></table></div>`);
        continue;
      }
      if (fence) {
        if (/^\s*```/.test(line)) {
          out.push(`<pre${fenceLang ? ` data-lang="${escapeHtml(fenceLang)}"` : ""}><code>${escapeHtml(fence.join("\n"))}</code></pre>`);
          fence = null;
        } else {
          fence.push(line);
        }
        continue;
      }
      if (/^\s*```/.test(line)) {
        closeParagraph();
        closeList();
        fence = [];
        fenceLang = line.trim().slice(3).trim().split(/\s+/)[0] || "";
        continue;
      }
      const heading = /^(#{1,6})\s+(.*)$/.exec(line);
      if (heading) {
        closeParagraph();
        closeList();
        const level = Math.min(heading[1].length + 2, 6);
        out.push(`<h${level}>${inline(heading[2])}</h${level}>`);
        continue;
      }
      if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) {
        closeParagraph();
        closeList();
        out.push("<hr>");
        continue;
      }
      const quote = /^\s*>\s?(.*)$/.exec(line);
      if (quote) {
        closeParagraph();
        closeList();
        out.push(`<blockquote>${inline(quote[1])}</blockquote>`);
        continue;
      }
      const bullet = /^\s*[-*]\s+(.*)$/.exec(line);
      const numbered = /^\s*\d+[.)]\s+(.*)$/.exec(line);
      if (bullet || numbered) {
        closeParagraph();
        const tag = bullet ? "ul" : "ol";
        if (!list || list.tag !== tag) {
          closeList();
          list = { tag, items: [] };
        }
        list.items.push((bullet || numbered)[1]);
        continue;
      }
      if (!line.trim()) {
        closeParagraph();
        closeList();
        continue;
      }
      closeList();
      paragraph.push(line);
    }
    if (fence) out.push(`<pre${fenceLang ? ` data-lang="${escapeHtml(fenceLang)}"` : ""}><code>${escapeHtml(fence.join("\n"))}</code></pre>`);
    closeParagraph();
    closeList();
    return out.join("");
  }

  function stableBoundary(text, from) {
    let inFence = false;
    let boundary = from;
    let index = from;
    for (;;) {
      const newline = text.indexOf("\n", index);
      if (newline < 0) break;
      const line = text.slice(index, newline);
      if (/^\s*(```|~~~)/.test(line)) inFence = !inFence;
      else if (!inFence && index > from && line.trim() === "" && newline + 1 < text.length && !/[ \t\n]/.test(text[newline + 1])) boundary = newline + 1;
      index = newline + 1;
    }
    return boundary;
  }

  const api = { renderMarkdown, escapeHtml, stableBoundary, markSecrets };
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.TalosMarkdown = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
