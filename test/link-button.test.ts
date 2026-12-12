import { test } from "node:test";
import assert from "node:assert/strict";
import { renderLinkButtons, linkOpenCommand, styleBefore } from "../src/tui/link-button.js";
import { plainText, terminalWidth } from "../src/tui/terminal-text.js";
const link = (href: string, label: string) => `\x1b]8;;${href}\x1b\\\x1b[4;34m${label}\x1b[0m\x1b]8;;\x1b\\`;
test("link buttons replace native underlined hyperlinks, retain targets and exact Unicode hit ranges", () => {
  const row = "日本 " + link("file:///tmp/report.pdf", "[ Panoramica ]") + " " + link("https://gobidgroup.com", "GobidGroup");
  const normal = renderLinkButtons([row]);
  assert.equal(plainText(normal.rows[0]!), plainText(row));
  assert.equal(terminalWidth(normal.rows[0]!), terminalWidth(row));
  assert.equal(normal.links[0]?.start, 6);
  assert.equal(normal.links[0]?.href, "file:///tmp/report.pdf");
  assert.equal(normal.links[1]?.href, "https://gobidgroup.com");
  assert.doesNotMatch(normal.rows[0]!, /\x1b\]8;|\x1b\[4[;m]/);
  assert.match(normal.rows[0]!, /48;2;40;42;54/);
  const hovered = renderLinkButtons([row], { x: 7, y: 1 });
  assert.match(hovered.rows[0]!, /48;2;255;255;255/);
  assert.deepEqual(hovered.links, normal.links);
  assert.doesNotMatch(renderLinkButtons([row], { x: 1, y: 1 }).rows[0]!, /48;2;255;255;255/);
});

test("after a button the surrounding style continues and panel links keep their own look", () => {
  const fill = "\x1b[48;2;19;27;36m";
  const panel = renderLinkButtons([fill + " " + `\x1b]8;;talos-tasks:open:group\x1b\\\x1b[1mTitolo\x1b[0m${fill}\x1b]8;;\x1b\\` + "   "]);
  assert.match(panel.rows[0]!, /\x1b\[1mTitolo\x1b\[0m\x1b\[48;2;19;27;36m\x1b\[0m\x1b\[48;2;19;27;36m   $/);
  assert.equal(panel.links[0]?.href, "talos-tasks:open:group");
  assert.match(renderLinkButtons([panel.rows[0]!.length ? fill + " " + `\x1b]8;;talos-tasks:open\x1b\\[ Lista ]\x1b]8;;\x1b\\` : ""], { x: 3, y: 1 }).rows[0]!, /48;2;255;255;255/);
  const chat = renderLinkButtons([fill + "x " + link("https://gobidgroup.com", "[ Apri ]") + " dopo"]);
  assert.match(chat.rows[0]!, /\[ Apri \]\x1b\[0m\x1b\[48;2;19;27;36m dopo$/);
  assert.equal(styleBefore("\x1b[1m\x1b[0m\x1b[48;2;1;2;3mabc\x1b[31m"), "\x1b[48;2;1;2;3m\x1b[31m");
});

test("WSL opens page URLs through Windows association with query data intact", () => {
  const url = "http://localhost:3310/direzione?vista=reparti&nome=un%20test#panoramica";
  const spec = linkOpenCommand(url, "linux", { WSL_DISTRO_NAME: "Ubuntu" })!;
  assert.equal(spec.command, "powershell.exe");
  assert.ok(spec.args.includes("-EncodedCommand"));
  const script = Buffer.from(spec.args.at(-1)!, "base64").toString("utf16le");
  assert.match(script, /Start-Process -FilePath \$target/);
  const target = Buffer.from(/FromBase64String\('([^']+)'\)/.exec(script)![1]!, "base64").toString("utf8");
  assert.equal(target, url);
  assert.equal(linkOpenCommand("javascript:alert(1)", "linux", {}), undefined);
});
test("Windows and WSL document links preserve spaces and filesystem targets", () => {
  for (const [url, platform, env, expected] of [
    ["file:///mnt/c/Users/name/My%20Report.pdf", "linux", { WSL_DISTRO_NAME: "Ubuntu" }, "C:\\Users\\name\\My Report.pdf"],
    ["file:///home/name/report.pdf", "linux", { WSL_DISTRO_NAME: "Ubuntu" }, "\\\\wsl.localhost\\Ubuntu\\home\\name\\report.pdf"],
    ["file:///C:/Users/name/My%20Report.pdf", "win32", {}, "C:\\Users\\name\\My Report.pdf"],
  ] as const) {
    const spec = linkOpenCommand(url, platform, env)!;
    const script = Buffer.from(spec.args.at(-1)!, "base64").toString("utf16le");
    const target = Buffer.from(/FromBase64String\('([^']+)'\)/.exec(script)![1]!, "base64").toString("utf8");
    assert.equal(target, expected);
  }
});

test("a stray hyperlink close before the side column does not hide the panel link from the terminal", () => {
  const row = "chat text   \x1b[0m\x1b]8;;\x1b\\\x1b[60G\x1b[90m│\x1b[0m \x1b]8;;talos-tasks:open\x1b\\\x1b[1mRedesign della schermata\x1b[0m\x1b]8;;\x1b\\";
  const painted = renderLinkButtons([row]);
  assert.doesNotMatch(painted.rows[0]!, /talos-tasks/, "the terminal must never receive the internal link");
  assert.equal(painted.links.length, 1);
  assert.equal(painted.links[0]?.href, "talos-tasks:open");
  assert.deepEqual([painted.links[0]?.start, painted.links[0]?.end], [62, 85], "the hit range follows the absolute column of the side panel");
  assert.match(plainText(painted.rows[0]!), /Redesign della schermata$/);
});
