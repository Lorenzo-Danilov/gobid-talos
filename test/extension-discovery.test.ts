import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {ToolRegistry} from '../src/tools/registry.js';
import {ExtensionHost} from '../src/extensions/loader.js';
import {registerExtensionTools} from '../src/extensions/ext-tools.js';
import {protocolCatalog} from '../src/tools/protocol-catalog.js';

test('native extensions expose their actual contracts through the capability catalog without running tools',async t=>{
 const cwd=mkdtempSync(join(tmpdir(),'talos-ext-inspect-'));t.after(()=>rmSync(cwd,{recursive:true,force:true}));
 const tools=new ToolRegistry(),host=new ExtensionHost(tools,cwd);let invoked=0;
 await host.setBundle('test-extension',api=>api.registerTool({name:'check_layout',description:'Checks rendered layout',schema:{type:'object',properties:{url:{type:'string'}}},handler:async()=>{invoked++;return 'ok';}}));
 t.after(()=>host.setBundle('test-extension',null));registerExtensionTools(tools,host);
 const context={cwd,signal:new AbortController().signal,confirm:async()=>true};
 const result=await tools.get('extensions_inspect')!.handler({id:'test-extension'},context) as {output:string};
 const inspected=JSON.parse(result.output);assert.equal(inspected.tools[0].name,'check_layout');
 assert.deepEqual(inspected.tools[0].inputSchema.properties.url,{type:'string'});assert.equal(invoked,0);
 assert.deepEqual(protocolCatalog(tools).capabilities.get('extensions.inspect'),['extensions_inspect']);
});

