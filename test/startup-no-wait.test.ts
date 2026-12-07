import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, readFileSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {failedMcpServers, mcpStartupNotice, MCP_STARTUP_NOTICE_MS} from '../src/tui/mcp-startup-notice.js';
import {cachedTalosUpdate, readUpdateCheck, writeUpdateCheck} from '../src/core/update-check.js';

const state=(errors:Record<string,string>,connected:string[]=[])=>({errors:new Map(Object.entries(errors)),connected:(name:string)=>connected.includes(name)});

test('failed MCP servers are listed by readable name, skipping config errors and servers that reconnected',()=>{
 const names=failedMcpServers(state({config:'x',github:'timeout',linear:'x'},['linear']),state({'plugin.gobidgroup.dokploy-gobidgroup':'timeout'}));
 assert.deepEqual(names,['github','dokploy-gobidgroup (gobidgroup)']);
 assert.equal(failedMcpServers(state({}),undefined).length,0);
 assert.equal(mcpStartupNotice([]),null);
 assert.match(mcpStartupNotice(['dokploy-gobidgroup (gobidgroup)'])!,/dokploy-gobidgroup.*\/mcp reconnect all/);
 assert.match(mcpStartupNotice(['a','b'])!,/2 .*a, b.*\/mcp reconnect all/);
 assert.ok(MCP_STARTUP_NOTICE_MS>3000&&MCP_STARTUP_NOTICE_MS<=15000);
});

test('update decision uses the saved check, without network',()=>{
 const env={TALOS_CONFIG_DIR:mkdtempSync(join(tmpdir(),'talos-upd-'))};
 assert.equal(readUpdateCheck(env),null);
 writeUpdateCheck(env,{checkedAt:123,tag:'v0.2.0'});
 const record=readUpdateCheck(env);assert.deepEqual(record,{checkedAt:123,tag:'v0.2.0'});
 assert.equal(cachedTalosUpdate('0.1.15',record)?.version,'0.2.0');
 assert.equal(cachedTalosUpdate('0.2.0',record),null,'gia aggiornato: nessuna proposta');
 assert.equal(cachedTalosUpdate('0.1.15',{checkedAt:1,tag:null}),null);
 writeFileSync(join(env.TALOS_CONFIG_DIR,'update-check.json'),JSON.stringify({checkedAt:1,tag:'$(rm -rf)'}));
 assert.equal(readUpdateCheck(env),null,'tag non semver rifiutato');
});

test('TUI bootstrap does not await MCP connections, other clients still do',()=>{
 const boot=readFileSync(new URL('../src/core/bootstrap.ts',import.meta.url),'utf8');
 const runtime=readFileSync(new URL('../src/plugins/runtime.ts',import.meta.url),'utf8');
 assert.match(boot,/const waitMcp = opts\.clientMode !== "tui";/);
 assert.match(boot,/if \(waitMcp\) await mcpReady;/);
 assert.doesNotMatch(boot,/^\s*await mcpReady;/m);
 assert.match(runtime,/if \(mcpMode === "wait"\) await connecting;/);
});
