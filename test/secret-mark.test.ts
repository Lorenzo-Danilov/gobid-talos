import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { SECRET_CHIP, markSecretPlaceholders } from "../src/tui/secret-mark.js";
import { plainText } from "../src/tui/terminal-text.js";
import { VaultOutputFilter } from "../src/core/project-vault.js";
import { liveSecretValues, redactText, secretShape } from "../src/core/secrets.js";
import { formatShellMessage } from "../src/core/user-shell.js";

const require = createRequire(import.meta.url);

test("i segnaposto dei segreti hanno uno sfondo proprio e il testo visibile non cambia", () => {
  const line = "\x1b[38;5;250mTOKEN=<vault:redacted> fine\x1b[0m";
  const marked = markSecretPlaceholders(line);
  assert.ok(marked.includes(`${SECRET_CHIP}<vault:redacted>\x1b[0m\x1b[38;5;250m fine`), "dopo il segnaposto torna lo stile della riga");
  assert.equal(plainText(marked), plainText(line));
  assert.equal(markSecretPlaceholders(marked), marked, "una riga gia' marcata non si marca due volte");
});

test("anche il segnaposto con la forma del segreto e la chiave privata sono marcati", () => {
  const line = redactText("key sk-ant-abcdefghijklmnopqrstuvwxyz0123", []);
  assert.match(line, /<segreto: \d+ caratteri/);
  assert.ok(markSecretPlaceholders(line).includes(SECRET_CHIP));
  assert.equal(markSecretPlaceholders("nessun segreto <qui>"), "nessun segreto <qui>");
});

test("l'estensione VS Code avvolge i segnaposto in uno span secret-mark", () => {
  const { escapeHtml, markSecrets, renderMarkdown } = require("../editors/vscode/media/markdown.js");
  assert.equal(markSecrets(escapeHtml("A=<vault:redacted>")), 'A=<span class="secret-mark">&lt;vault:redacted&gt;</span>');
  assert.match(renderMarkdown('chiave <segreto: 40 caratteri, inizia con "sk-">'), /<span class="secret-mark">&lt;segreto: 40 caratteri/);
  assert.equal(markSecrets(escapeHtml("<b>")), "&lt;b&gt;");
});

test("l'output dal vivo nasconde anche i valori dei file .env e delle variabili segrete", t => {
  const cwd = mkdtempSync(join(tmpdir(), "talos-live-secret-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  writeFileSync(join(cwd, ".env"), "DB_PASSWORD=Sup3rS3gretoDb\n");
  const env = { TALOS_CONFIG_DIR: join(cwd, "..", `cfg-${Date.now()}`), STRIPE_API_KEY: "stripeKeyValue123" };
  const values = liveSecretValues({ cwd, env });
  assert.deepEqual(values.vault, []);
  const filter = new VaultOutputFilter(values.other, secretShape);
  const shown = filter.push("db Sup3rS3g") + filter.push("retoDb e stripeKeyValue123\n", true);
  assert.equal(shown, `db ${secretShape("Sup3rS3gretoDb")} e ${secretShape("stripeKeyValue123")}\n`);
  assert.doesNotMatch(shown, /Sup3r|stripeKey/);
});

test("l'output dei comandi ! dell'utente arriva al modello senza segreti", t => {
  const cwd = mkdtempSync(join(tmpdir(), "talos-user-shell-secret-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const env = { TALOS_CONFIG_DIR: join(cwd, "..", `cfg-${Date.now()}`), GITHUB_TOKEN: "ghTokenValue12345" };
  const message = formatShellMessage({ command: "env", stdout: "GITHUB_TOKEN=ghTokenValue12345", stderr: "", exitCode: 0 } as never, { cwd, env });
  assert.doesNotMatch(message, /ghTokenValue12345/);
});
