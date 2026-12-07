import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { applyModelChoice, pickEffort } from "../src/tui/model-selection.js";
import { getLanguage, setLanguage, tr } from "../src/tui/i18n.js";
import { providerLabel } from "../src/tui/provider-label.js";
import { providerRows, actionsFor, rowStatusLabel } from "../src/tui/provider-menu.js";
import { ProviderRegistry } from "../src/providers/registry.js";
import { buildManualInstructions } from "../src/providers/openrouter-manual-fallback.js";
import { selectOption } from "../src/tui/selector.js";
import type { Harness } from "../src/core/bootstrap.js";
import type { InputControl } from "../src/tui/repl.js";
import type { TuiTheme } from "../src/tui/branding.js";

const theme = new Proxy({}, { get: () => (s: string) => s }) as TuiTheme;

test("existing providers and model menus follow language changes without changing model or effort IDs", async () => {
  const original = getLanguage();
  const provider = { id: "chatgpt", label: "ChatGPT" };
  const harness = { env: { TALOS_MODELS_DEV: "0", TALOS_NO_GLOBAL_CONFIG: "1" }, config: { effort: "high" } } as unknown as Harness;
  const expected = [
    ["it", "abbonamento", "Impostazione predefinita del provider", "da configurare", "imposta API key", "modalita' manuale"],
    ["en", "subscription", "Provider default", "not configured", "set API key", "manual mode"],
    ["es", "suscripción", "Valor predeterminado del proveedor", "sin configurar", "configurar clave API", "modo manual"],
    ["de", "Abonnement", "Anbieterstandard", "nicht konfiguriert", "API-Schlüssel festlegen", "manueller Modus"],
  ] as const;
  try {
    for (const [language, subscription, description, status, action, manual] of expected) {
      setLanguage(language);
      assert.equal(providerLabel(provider), `ChatGPT (${subscription})`);
      assert.equal(providerLabel({ id: "claude-code", label: "Claude Code" }), `Claude Code (${subscription})`);
      assert.equal(providerLabel({ id: "custom", label: "My provider" }), "My provider");
      const row = providerRows(harness.env, new ProviderRegistry(), "").find(row => row.id === "openai")!;
      assert.equal(rowStatusLabel(row), status);
      assert.equal(actionsFor(harness.env, row)[0]?.label, action);
      assert.ok(buildManualInstructions("https://example.test/auth", undefined, tr).lines[0]?.includes(manual));
      const select = (async (options: Parameters<typeof selectOption>[0]) => {
        assert.equal(options.options[0]?.detail, description);
        assert.deepEqual(options.options.map(option => option.value), ["", "low", "medium", "high", "xhigh", "max"]);
        assert.equal(options.currentKey, "high");
        return null;
      }) as typeof selectOption;
      await pickEffort("anthropic/claude-fable-5-1", harness, {} as InputControl, theme, () => 90, select);
    }
  } finally { setLanguage(original); }
});
test("model and effort commit together, cancellation and unsupported providers change nothing", async () => {
  const root = mkdtempSync(join(tmpdir(), "talos-model-choice-"));
  const writes: string[] = [];
  const harness = { env: { TALOS_CONFIG_DIR: root, TALOS_MODELS_DEV: "0" },
    config: { model: "anthropic/claude-sonnet-4-6", effort: "high" },
    providers: { resolve: (id: string) => id.startsWith("anthropic/") ? { provider: { id: "anthropic" }, modelId: id.slice(10) } : null },
    setModel(model: string) { this.config = { ...this.config, model }; },
  } as unknown as Harness;
  const ctl = { write: (s: string) => writes.push(s), refresh: () => {}, setRoomStatus: () => {} } as unknown as InputControl;
  try {
    const cancel = (async () => null) as typeof selectOption;
    assert.equal(await applyModelChoice("anthropic/claude-fable-5-1", harness, ctl, theme, () => 90, cancel), false);
    assert.equal(harness.config.model, "anthropic/claude-sonnet-4-6"); assert.equal(harness.config.effort, "high");
    assert.equal(existsSync(join(root, "config.json")), false);
    const pick = (async (options: Parameters<typeof selectOption>[0]) => {
      assert.deepEqual(options.options.map(o => o.value), ["", "low", "medium", "high", "xhigh", "max"]);
      assert.equal(harness.config.model, "anthropic/claude-sonnet-4-6");
      return options.options.find(o => o.value === "xhigh");
    }) as typeof selectOption;
    assert.equal(await applyModelChoice("anthropic/claude-fable-5-1", harness, ctl, theme, () => 90, pick), true);
    assert.equal(harness.config.effort, "xhigh"); assert.equal(harness.config.model, "anthropic/claude-fable-5-1");
    const saved = JSON.parse(readFileSync(join(root, "config.json"), "utf8"));
    assert.equal(saved.model, harness.config.model); assert.equal(saved.effort, "xhigh");
    assert.equal(await applyModelChoice("unknown/model", harness, ctl, theme, () => 90, pick), false);
    assert.deepEqual(writes, []);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('model changes warn about cache and cost once; unchanged models, effort-only changes and cancellation do not',async()=>{
 const root=mkdtempSync(join(tmpdir(),'talos-model-cache-warning-')),notices:string[]=[];
 const harness={env:{TALOS_CONFIG_DIR:root,TALOS_MODELS_DEV:'0'},config:{model:'provider/model-a',effort:'high'},
  providers:{resolve:(id:string)=>id==='alias-a'?{provider:{id:'provider'},modelId:'model-a'}:id.startsWith('provider/')?{provider:{id:'provider'},modelId:id.slice(9)}:null},
  setModel(model:string){this.config={...this.config,model};}} as unknown as Harness;
 const ctl={write(){},refresh(){},setRoomStatus:(text:string)=>notices.push(text)} as unknown as InputControl;
 try{
  await applyModelChoice('alias-a',harness,ctl,theme,()=>100,undefined,'');assert.equal(notices.length,0);assert.equal(harness.config.effort,'');
  await applyModelChoice('provider/model-a',harness,ctl,theme,()=>100,undefined,'');assert.equal(notices.length,0);
  const cancel=(async()=>null) as typeof selectOption;
  await applyModelChoice('provider/model-b',harness,ctl,theme,()=>100,cancel);assert.equal(notices.length,0);
  await applyModelChoice('provider/model-b',harness,ctl,theme,()=>100,undefined,'');assert.equal(notices.length,1);
  assert.match(notices[0]!,/cache/i);assert.match(notices[0]!,/costi|cost more|quota/i);
  await applyModelChoice('provider/model-b',harness,ctl,theme,()=>100,undefined,'');assert.equal(notices.length,1);
 }finally{rmSync(root,{recursive:true,force:true});}
});
