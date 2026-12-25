import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { providerAccount } from "../src/core/account-fingerprint.js";
import { rememberSessionAccount, sessionAccountChanged } from "../src/core/session-account.js";
import { WorkspaceSession } from "../src/core/workspace-sessions.js";
import { runTurn } from "../src/core/agent.js";
import { buildConfig } from "../src/core/config.js";
import { Session } from "../src/core/session.js";
import { ToolRegistry } from "../src/tools/registry.js";
import { confirmAccountChange } from "../src/tui/account-change-prompt.js";
import { accountChangedNotice, openElsewhereNotice, sessionNotices, writeOpenElsewhere, type NoticeHarness } from "../src/tui/session-notices.js";
import { announceSessionNotices } from "../src/rpc/session-notices.js";
import { getLanguage, setLanguage } from "../src/tui/i18n.js";

function fixture(t: { after(fn: () => void): void }) {
  const root = mkdtempSync(join(tmpdir(), "talos-notices-"));
  const language = getLanguage();
  setLanguage("it");
  t.after(() => { setLanguage(language); rmSync(root, { recursive: true, force: true }); });
  const codex = join(root, "codex"), claude = join(root, "claude"), sessions = join(root, "sessions");
  for (const dir of [codex, claude, sessions]) mkdirSync(dir);
  const env = { HOME: root, CODEX_HOME: codex, CLAUDE_CONFIG_DIR: claude, TALOS_SESSION_BUS_DIR: join(root, "bus"), TALOS_CONFIG_DIR: join(root, "config") } as NodeJS.ProcessEnv;
  const signIn = (account?: string) => writeFileSync(join(codex, "auth.json"), JSON.stringify({ tokens: { access_token: ["finto", "accesso"].join("-"), ...(account ? { account_id: account } : {}) } }));
  const harness = (id: string, workspaceSession?: WorkspaceSession) => ({ session: { id }, workspaceSession, config: { sessionDir: sessions, model: "chatgpt/m" }, env,
    providers: { resolve: () => ({ provider: { id: "chatgpt" }, modelId: "m" }) } }) as unknown as NoticeHarness;
  return { root, claude, sessions, env, signIn, harness };
}

test("la chat aperta in un altro terminale viene segnalata, le altre chat no", (t) => {
  const f = fixture(t), cwd = join(f.root, "progetto");
  mkdirSync(cwd);
  const mine = new WorkspaceSession({ cwd, sessionId: "s-1", env: f.env }), other = new WorkspaceSession({ cwd, sessionId: "s-2", env: f.env });
  t.after(() => { mine.close(); other.close(); });
  assert.equal(openElsewhereNotice(f.harness("s-1", mine)), "");
  const twin = new WorkspaceSession({ cwd, sessionId: "s-1", env: f.env });
  assert.match(openElsewhereNotice(f.harness("s-1", mine)), /aperta anche in un altro terminale:/);
  twin.update({ state: "busy", task: "correggo il login" });
  assert.match(openElsewhereNotice(f.harness("s-1", mine)), /sta lavorando \(correggo il login\)/);
  const written: string[] = [];
  writeOpenElsewhere(f.harness("s-1", mine), { write: (text) => { written.push(text); } }, { yellow: (text) => text });
  assert.equal(written.length, 1);
  twin.close();
  assert.equal(openElsewhereNotice(f.harness("s-1", mine)), "");
  assert.equal(openElsewhereNotice(f.harness("s-1")), "");
});

test("il cambio di account si riconosce solo fra due account noti e non salva l'identificativo", (t) => {
  const f = fixture(t);
  f.signIn("conto-uno");
  assert.equal(sessionAccountChanged(f.sessions, "s-1", "chatgpt", f.env), false);
  rememberSessionAccount(f.sessions, "s-1", "chatgpt", f.env);
  assert.equal(sessionAccountChanged(f.sessions, "s-1", "chatgpt", f.env), false);
  assert.ok(!readFileSync(join(f.sessions, "s-1", "account.json"), "utf8").includes("conto-uno"));
  f.signIn();
  assert.equal(sessionAccountChanged(f.sessions, "s-1", "chatgpt", f.env), false, "senza identificativo non si avvisa");
  f.signIn("conto-due");
  assert.equal(sessionAccountChanged(f.sessions, "s-1", "chatgpt", f.env), true);
  assert.equal(sessionAccountChanged(f.sessions, "s-2", "chatgpt", f.env), false);
  assert.match(accountChangedNotice(f.harness("s-1")), /altro account/);
  assert.equal(sessionNotices(f.harness("s-1")).length, 1);
  rememberSessionAccount(f.sessions, "s-1", "chatgpt", f.env);
  assert.deepEqual(sessionNotices(f.harness("s-1")), []);
  writeFileSync(join(f.sessions, "s-1", "account.json"), "{rotto");
  assert.equal(sessionAccountChanged(f.sessions, "s-1", "chatgpt", f.env), false);
});

test("l'account Claude viene dal profilo locale e mai da un token passato a mano", (t) => {
  const f = fixture(t);
  assert.equal(providerAccount("claude-code", f.env), undefined);
  writeFileSync(join(f.claude, ".claude.json"), JSON.stringify({ oauthAccount: { accountUuid: "u-1", organizationUuid: "o-1" } }));
  const first = providerAccount("claude-code", f.env);
  assert.match(first!, /^[a-f0-9]{64}$/);
  writeFileSync(join(f.claude, ".claude.json"), JSON.stringify({ oauthAccount: { accountUuid: "u-1", organizationUuid: "o-2" } }));
  assert.notEqual(providerAccount("claude-code", f.env), first);
  assert.equal(providerAccount("claude-code", { ...f.env, CLAUDE_CODE_OAUTH_TOKEN: ["finto", "valore"].join("-") }), undefined);
  assert.equal(providerAccount("openai", f.env), undefined);
});

test("la conferma blocca l'invio solo quando si sceglie di non continuare", async (t) => {
  const f = fixture(t), written: string[] = [];
  const ctl = { write: (text: string) => { written.push(text); } };
  let asked = 0;
  const options = (value: boolean | undefined, interactive = true) => ({ ctl, theme: { yellow: (text: string) => text }, terminalColumns: () => 80, signal: new AbortController().signal, interactive,
    choose: async () => { asked += 1; return value === undefined ? null : { label: "", detail: "", value }; } }) as unknown as Parameters<typeof confirmAccountChange>[1];
  const harness = f.harness("s-1") as Parameters<typeof confirmAccountChange>[0];
  f.signIn("conto-uno");
  rememberSessionAccount(f.sessions, "s-1", "chatgpt", f.env);
  assert.equal(await confirmAccountChange(harness, options(false)), true);
  assert.equal(asked, 0);
  f.signIn("conto-due");
  assert.equal(await confirmAccountChange(harness, options(false)), false);
  assert.equal(await confirmAccountChange(harness, options(undefined)), false);
  assert.match(written.join(""), /Messaggio non inviato/);
  assert.equal(await confirmAccountChange(harness, options(true)), true);
  assert.equal(asked, 3);
  assert.equal(await confirmAccountChange(harness, options(false, false)), true, "senza terminale avvisa e prosegue");
  assert.equal(asked, 3);
});

test("un turno vero ricorda l'account; un risveglio automatico no", async (t) => {
  const f = fixture(t);
  f.signIn("conto-uno");
  const config = buildConfig({ cwd: f.root, env: { ...f.env, TALOS_NO_GLOBAL_CONFIG: "1" } }), session = Session.create(config.sessionDir, "s-turno");
  const deps = { provider: { id: "chatgpt", models: [], complete: async () => ({ text: "fatto", toolCalls: [], stopReason: "end" as const }) }, tools: new ToolRegistry(), session, config, env: f.env, confirm: async () => true };
  await runTurn({ ...deps, runtimeEventOnly: true }, "", () => {}, new AbortController().signal);
  f.signIn("conto-due");
  assert.equal(sessionAccountChanged(config.sessionDir, session.id, "chatgpt", f.env), false);
  await runTurn(deps, "ciao", () => {}, new AbortController().signal);
  f.signIn("conto-tre");
  assert.equal(sessionAccountChanged(config.sessionDir, session.id, "chatgpt", f.env), true);
});

test("RPC ed editor ricevono l'avviso senza fermarsi", async (t) => {
  const f = fixture(t), shown: string[] = [];
  f.signIn("conto-uno");
  rememberSessionAccount(f.sessions, "s-1", "chatgpt", f.env);
  f.signIn("conto-due");
  announceSessionNotices({ ...f.harness("s-1"), host: { currentContext: () => ({ ui: { notify: (text: string, level: string) => { shown.push(level + ":" + text); } } }) } } as unknown as Parameters<typeof announceSessionNotices>[0]);
  assert.deepEqual(shown, []);
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(shown.length, 1);
  assert.match(shown[0]!, /^warn:.*altro account/);
});
