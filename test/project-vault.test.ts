import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync, statSync, chmodSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ProjectVault, maskVault, VaultOutputFilter, vaultDotenv, vaultProcessBindings } from "../src/core/project-vault.js";
import { bashTool, writeTool } from "../src/tools/builtin.js";
import { vaultListTool } from "../src/tools/vault.js";
import { redactToolResult } from "../src/core/secrets.js";
import { normalizeMcpToolResult, textFromMcpToolResult } from "../src/mcp/protocol.js";
import { backgroundManager } from "../src/core/background.js";
import type { ToolContext } from "../src/core/types.js";
function fixture(t: {after(fn:()=>void):void}) {
 const root=mkdtempSync(join(tmpdir(),"talos-vault-test-")),cwd=join(root,"project");mkdirSync(cwd);
 const env={...process.env,TALOS_CONFIG_DIR:join(root,"private"),TALOS_SANDBOX:"0",TALOS_BASH_AUTO_BACKGROUND_MS:"0"};
 t.after(()=>rmSync(root,{recursive:true,force:true}));
 const vault=new ProjectVault(cwd,env);
 const ctx:ToolContext={cwd,env,signal:new AbortController().signal,confirm:async()=>true};
 return {root,cwd,env,vault,ctx};
}
const secret="distinctive-vault-value-$'\"!42";
test("encrypted persistence, canonical project isolation, and metadata-only discovery",async t=>{
 const {root,cwd,env,vault,ctx}=fixture(t);
 vault.set("API_TOKEN",secret);
 assert.deepEqual(new ProjectVault(cwd,env).names(),["API_TOKEN"]);
 assert.equal(vault.resolve({APP_TOKEN:"API_TOKEN"}).APP_TOKEN,secret);
 const file=readFileSync(join(vault.directory,"values.json"),"utf8");
 assert.ok(!file.includes(secret));assert.ok(!file.includes("API_TOKEN"));
 if(process.platform!=="win32")assert.equal(statSync(join(vault.directory,"master.key")).mode&0o777,0o600);
 const other=join(root,"other");mkdirSync(other);assert.deepEqual(new ProjectVault(other,env).names(),[]);
 const alias=join(root,"alias");symlinkSync(cwd,alias,"dir");assert.deepEqual(new ProjectVault(alias,env).names(),["API_TOKEN"]);
 const list=normalizeMcpToolResult(await vaultListTool.handler({},ctx));
 assert.match(textFromMcpToolResult(list),/API_TOKEN/);assert.ok(!JSON.stringify(list).includes(secret));
 vault.delete("API_TOKEN");assert.deepEqual(vault.names(),[]);
});
test("corrupt ciphertext and unsafe local permissions fail closed",t=>{
 const {vault}=fixture(t);vault.set("TOKEN",secret);
 const path=join(vault.directory,"values.json"),old=readFileSync(path,"utf8"),data=JSON.parse(old);data.tag=Buffer.alloc(16).toString("base64");
 writeFileSync(path,JSON.stringify(data));assert.throws(()=>vault.names(),/danneggiato/);
 writeFileSync(path,old);
 if(process.platform!=="win32"){chmodSync(path,0o644);assert.throws(()=>vault.resolve({TOKEN:"TOKEN"}));}
});
test("streaming masks split values and serialized forms before logging, including final prefixes",()=>{
 const value="aB/C+d=1234", filter=new VaultOutputFilter([value]);
 let out=filter.push("before aB/");assert.equal(out,"before ");
 out+=filter.push("C+d=1234 after");out+=filter.push("",true);
 assert.equal(out,"before <vault:redacted> after");
 for(const encoded of [value,encodeURIComponent(value),Buffer.from(value).toString("base64"),JSON.stringify(value).slice(1,-1)])assert.ok(!maskVault(encoded,[value]).includes(encoded));
 const partial=new VaultOutputFilter([value]);assert.equal(partial.push("aB/"),"");assert.equal(partial.push("",true),"<vault:redacted>");
});
test("vault values are masked in all tool result channels even when ordinary masking is disabled",t=>{
 const {vault,ctx}=fixture(t);vault.set("VALUE",secret);
 const result=redactToolResult({...ctx,env:{...ctx.env,TALOS_SECRET_MASK:"0"}}, {type:"tool_result",callId:"r",output:secret,content:[{type:"text",text:secret}],structuredContent:{nested:[secret]}});
 assert.ok(!JSON.stringify(result).includes(secret));assert.match(result.output,/vault:redacted/);
});
test("dotenv export preserves unrelated assignments and never evaluates shell syntax",async t=>{
 const {vault,cwd,ctx}=fixture(t);vault.set("TOKEN",secret);
 const path=join(cwd,".env");writeFileSync(path,"# comment\nPORT=3000\nAPI_TOKEN=old\nAPI_TOKEN=duplicate\n");
 const result=normalizeMcpToolResult(await writeTool.handler({path:".env",vault_env:{API_TOKEN:"TOKEN"}},ctx));
 assert.notEqual(result.isError,true);const content=readFileSync(path,"utf8");
 assert.match(content,/# comment\nPORT=3000/);assert.equal(content.split("API_TOKEN=").length,2);
 assert.equal(JSON.parse(content.split("API_TOKEN=")[1]!.trim()),secret);
 assert.ok(!JSON.stringify(result).includes(secret));
 if(process.platform!=="win32")assert.equal(statSync(path).mode&0o777,0o600);
 const rejected=normalizeMcpToolResult(await writeTool.handler({path:"app.js",vault_env:{API_TOKEN:"TOKEN"}},ctx));assert.equal(rejected.isError,true);
 const refused=normalizeMcpToolResult(await writeTool.handler({path:".env",vault_env:{API_TOKEN:"TOKEN"}},{...ctx,confirm:async()=>false}));assert.equal(refused.isError,true);assert.equal(readFileSync(path,"utf8"),content);
 assert.equal(vaultDotenv("A=old\r\nB=keep\r\n",{A:"new"}),"A=\"new\"\r\nB=keep\r\n");
});
test("process-only injection redacts foreground structured output and background logs without mutating Talos env",async t=>{
 const {vault,ctx,env}=fixture(t);vault.set("TOKEN",secret);
 const command='node -e "process.stdout.write(process.env.APP_TOKEN);process.stderr.write(process.env.APP_TOKEN)"';
 const result=normalizeMcpToolResult(await bashTool.handler({command,vault_env:{APP_TOKEN:"TOKEN"},structured:true},ctx));
 assert.notEqual(result.isError,true);assert.ok(!JSON.stringify(result).includes(secret));assert.match(textFromMcpToolResult(result),/vault:redacted/);assert.equal(env.APP_TOKEN,undefined);
 const bg=normalizeMcpToolResult(await bashTool.handler({command:'node -e "const s=process.env.APP_TOKEN;process.stdout.write(s.slice(0,7));setTimeout(()=>console.log(s.slice(7)),50)"',vault_env:{APP_TOKEN:"TOKEN"},background:true,yield_time_ms:0},ctx));
 const id=/\[(shell\d+)\]/.exec(textFromMcpToolResult(bg))?.[1];assert.ok(id);t.after(()=>backgroundManager.kill(id));
 await backgroundManager.waitForTask(id,ctx.signal,{timeoutMs:5000});
 assert.ok(!backgroundManager.get(id)!.output.includes(secret));assert.match(backgroundManager.get(id)!.output,/vault:redacted/);
});
test("vault cannot override runtime controls or store encrypted files inside the repository",t=>{
 const {cwd}=fixture(t);for(const name of ["TALOS_SANDBOX","BASH_ENV","NODE_OPTIONS","PATH","LD_PRELOAD"])assert.throws(()=>vaultProcessBindings({[name]:"x"}));
 assert.throws(()=>new ProjectVault(cwd,{TALOS_CONFIG_DIR:join(cwd,".talos")}).set("TOKEN",secret),/fuori dal repository/);
});

test("dotenv updates respect quoted multiline blocks and refuse unclosed strings",()=>{
 assert.equal(vaultDotenv("TOKEN=\"old\ncontinued\"\nNOTE='line one\nTOKEN=inside-note\nlast'\n",{TOKEN:"new"}),"TOKEN=\"new\"\nNOTE='line one\nTOKEN=inside-note\nlast'\n");
 assert.throws(()=>vaultDotenv("TOKEN=\"unclosed\nsecret",{TOKEN:"new"}),/non chiusa/);
});

test("host file policy, missing references and command refusal preserve the existing gates",async t=>{
 const {vault,ctx,cwd}=fixture(t);vault.set("TOKEN",secret);
 const blocked=normalizeMcpToolResult(await writeTool.handler({path:".env",vault_env:{TOKEN:"TOKEN"}},{...ctx,filePolicy:{access:()=>{throw new Error("host policy denied");}}}));
 assert.equal(blocked.isError,true);assert.throws(()=>readFileSync(join(cwd,".env")));
 await assert.rejects(()=>bashTool.handler({command:"echo never",vault_env:{TOKEN:"MISSING"}},ctx),/assente/);
 const denied=normalizeMcpToolResult(await bashTool.handler({command:"echo never",vault_env:{TOKEN:"TOKEN"}},{...ctx,confirm:async()=>false}));
 assert.equal(denied.isError,true);assert.ok(!textFromMcpToolResult(denied).includes(secret));
});

test("encoded copies of a secret are masked and ordinary text ending like a secret is not",()=>{
 const run=(value:string,text:string)=>new VaultOutputFilter([value]).push(text,true);
 for(const prefix of ["","u","us","user:"])for(const suffix of ["","\n","tail"])for(const format of ["base64","base64url","hex"] as const){
  const encoded=Buffer.from(prefix+secret+suffix).toString(format),output=run(secret,"out "+encoded);
  assert.match(output,/vault:redacted/,format+prefix+suffix);assert.ok(!output.includes(encoded));
 }
 assert.equal(run("/private/token","path/"),"path/");
 assert.equal(run("abcd","61626364 is short"),"<vault:redacted> is short");
 assert.equal(run("abc","616263 is too short to tell apart"),"616263 is too short to tell apart");
});
