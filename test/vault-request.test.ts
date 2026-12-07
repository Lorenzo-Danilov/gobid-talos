import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync,mkdirSync,rmSync,readFileSync,readdirSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { stdout } from "node:process";
import { requestVaultSecret } from "../src/tui/vault-request.js";
import { vaultRequestTool } from "../src/tools/vault.js";
import { ProjectVault } from "../src/core/project-vault.js";
import { BottomInput } from "../src/tui/bottom-input.js";
import { plainText } from "../src/tui/terminal-text.js";
import { normalizeMcpToolResult,textFromMcpToolResult } from "../src/mcp/protocol.js";
import { buildConfig } from "../src/core/config.js";
import { Session } from "../src/core/session.js";
import { createToolRegistry } from "../src/core/bootstrap.js";
import { runTurn } from "../src/core/agent.js";
import type { Provider,ToolContext } from "../src/core/types.js";
function fixture(t:{after(fn:()=>void):void}) {
 const root=mkdtempSync(join(tmpdir(),"vault-request-")),cwd=join(root,"app");mkdirSync(cwd);
 const env={...process.env,TALOS_CONFIG_DIR:join(root,"private"),TALOS_NO_GLOBAL_CONFIG:"1",TALOS_COMPACTION:"0",TALOS_AUTO_TITLE:"0"};
 t.after(()=>rmSync(root,{recursive:true,force:true}));
 return {cwd,env,store:new ProjectVault(cwd,env)};
}
const secret="password !@'$= with spaces";
test("private request lets the user choose a name and saves the value without returning it",async t=>{
 const f=fixture(t),inputs=["SISTER_PASSWORD",secret],fields:unknown[]=[];
 const result=await requestVaultSecret({...f,signal:new AbortController().signal,name:"API_TOKEN",reason:"Access the application",prompt:async(label,options)=>{fields.push({label,options});return inputs.shift()!;}});
 assert.deepEqual(result,{status:"saved",name:"SISTER_PASSWORD"});assert.equal(f.store.resolve({A:"SISTER_PASSWORD"}).A,secret);
 assert.ok(!JSON.stringify({result,fields}).includes(secret));
 assert.equal((fields[1] as {options:{secret:boolean}}).options.secret,true);
 assert.equal((fields[1] as {options:{panelTitle?:string}}).options.panelTitle,undefined,"request stays in the compact chat input");
});
for(const cancelAt of [0,1])test(`cancelling private step ${cancelAt+1} never saves a value`,async t=>{
 const f=fixture(t);let count=0;
 const result=await requestVaultSecret({...f,signal:new AbortController().signal,prompt:async()=>count++===cancelAt?null:"PASSWORD"});
 assert.equal(result.status,"cancelled");assert.deepEqual(f.store.names(),[]);
});
test("a changed workspace or aborted turn cannot save the submitted value",async t=>{
 const f=fixture(t),controller=new AbortController();let count=0;
 const result=await requestVaultSecret({...f,signal:controller.signal,prompt:async()=>{if(count++===0)return "PASSWORD";controller.abort();return secret;}});
 assert.equal(result.status,"cancelled");assert.deepEqual(f.store.names(),[]);
 let alive=true;count=0;
 const moved=await requestVaultSecret({...f,signal:new AbortController().signal,alive:()=>alive,prompt:async()=>{if(count++===0)return "PASSWORD";alive=false;return secret;}});
 assert.equal(moved.status,"cancelled");assert.deepEqual(f.store.names(),[]);
});
test("tool only accepts reference metadata, ignores extra host fields and never falls back to a public ask",async t=>{
 const f=fixture(t);const ctx:ToolContext={...f,signal:new AbortController().signal,confirm:async()=>true,ask:async()=>{assert.fail("No public question for secrets");return null;}};
 const unavailable=normalizeMcpToolResult(await vaultRequestTool.handler({},ctx));assert.match(textFromMcpToolResult(unavailable),/unavailable/);
 await assert.rejects(()=>vaultRequestTool.handler({value:secret},ctx),/mai un valore/);
 const saved=normalizeMcpToolResult(await vaultRequestTool.handler({name:"PASSWORD"},{...ctx,requestVaultSecret:async()=>{f.store.set("PASSWORD",secret);return {status:"saved",name:"PASSWORD",value:secret} as {status:"saved";name:string};}}));
 assert.ok(!JSON.stringify(saved).includes(secret));assert.deepEqual(saved.structuredContent,{status:"saved",name:"PASSWORD"});
});
test("compact secret input masks every painted row and restores the chat draft without submitting a user message",async t=>{
 const original=stdout.write;stdout.write=(()=>true) as typeof stdout.write;
 let submitted=0;const input=new BottomInput({promptText:()=>"> ",footerLines:()=>[],hint:()=>"",completion:()=>null,onSubmit:async()=>{submitted++;},onQuit:()=>{}});
 const probe=input as unknown as {active:boolean;buffer:string;cursor:number;cols():number;rows():number;paintedRows:readonly string[];log:string[];feed(text:string):void};
 probe.active=true;probe.cols=()=>70;probe.rows=()=>24;probe.buffer="existing draft";probe.cursor=14;
 t.after(()=>{input.requestQuit();stdout.write=original;});
 const pending=input.promptInput("Vault · protected value · Enter saves",{secret:true,initialValue:secret});
 assert.ok(!plainText(probe.paintedRows.join("\n")).includes(secret));assert.match(plainText(probe.paintedRows.join("\n")),/•/);
 assert.ok(!JSON.stringify(probe.log).includes(secret));probe.feed("\r");assert.equal(await pending,secret);assert.equal(probe.buffer,"existing draft");assert.equal(submitted,0);
});
test("runTurn exposes the private host hook and the provider and session receive only vault metadata",async t=>{
 const f=fixture(t),config=buildConfig({cwd:f.cwd,env:f.env}),session=Session.create(config.sessionDir,"vault-request"),tools=createToolRegistry({TALOS_TOOL_PROFILE:"standard",TALOS_DEFER_TOOLS:"0"});
 let turns=0;const provider:Provider={id:"fake",models:[],complete:async request=>{
  assert.ok(!JSON.stringify(request).includes(secret));
  if(++turns===1)return {text:"",stopReason:"tool_use",toolCalls:[{type:"tool_call",id:"private",name:"vault_request",input:{name:"PASSWORD",reason:"Run app"}}]};
  const result=request.messages.flatMap(message=>message.content).find(part=>part.type==="tool_result");assert.ok(result&&result.type==="tool_result");assert.match(result.output,/saved/);
  return {text:"Saved",stopReason:"end",toolCalls:[]};
 }};
 await runTurn({config,session,tools,provider,env:f.env,confirm:async()=>true,requestVaultSecret:async()=>{f.store.set("PASSWORD",secret);return {status:"saved",name:"PASSWORD"};}},"Request a password privately",()=>{},new AbortController().signal);
 assert.equal(turns,2);
 for(const file of readdirSync(config.sessionDir))if(file.endsWith(".jsonl"))assert.ok(!readFileSync(join(config.sessionDir,file),"utf8").includes(secret));
});

test("request results have a readable private receipt while the model-facing metadata stays unchanged",async()=>{
 const {userQuestionOutput}=await import("../src/tui/live-output.js");
 const result={output:'{"status":"saved","name":"PASSWORD"}',structuredContent:{status:"saved",name:"PASSWORD"}};
 const visible=userQuestionOutput({type:"tool_call",id:"private",name:"vault_request",input:{}},result);
 assert.match(visible,/PASSWORD/);assert.doesNotMatch(visible,/\{"status"/);assert.equal(result.structuredContent.status,"saved");
});
