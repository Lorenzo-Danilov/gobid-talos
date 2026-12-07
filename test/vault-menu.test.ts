import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { showVaultMenu, type VaultMenuOptions } from "../src/tui/vault-menu.js";
import { ProjectVault } from "../src/core/project-vault.js";
import { selectOption, renderSelector } from "../src/tui/selector.js";
import { makeTheme } from "../src/tui/branding.js";
import { DEFAULT_UI } from "../src/core/config.js";
import { GOBIDGROUP_DARK } from "../src/tui/theme.js";
import { plainText, terminalWidth } from "../src/tui/terminal-text.js";
import { liveCommandAllowed } from "../src/tui/live-command.js";
import { BUILTIN_COMMANDS } from "../src/tui/commands.js";
import type { PanelInputOptions } from "../src/tui/input-panel.js";
type Request=Parameters<typeof selectOption>[0];
function fixture(t:{after(fn:()=>void):void},actions:unknown[],inputs:(string|null)[]=[]) {
 const root=mkdtempSync(join(tmpdir(),"vault-menu-")),cwd=join(root,"app");mkdirSync(cwd);
 t.after(()=>rmSync(root,{recursive:true,force:true}));
 const env={...process.env,TALOS_CONFIG_DIR:join(root,"private")};
 const frames:Request[]=[],prompts:{label:string;options?:PanelInputOptions}[]=[];
 const store=new ProjectVault(cwd,env);
 const choose=(async(opts:Request)=>{
  frames.push(opts);const action=actions.shift();
  if(action===null||action===undefined)return null;
  if(typeof action==="function")return action(opts,store);
  const option=opts.options.find(row=>row.value===action);assert.ok(option,`Missing action ${String(action)}`);return option;
 }) as typeof selectOption;
 const opts:VaultMenuOptions={cwd,env,theme:makeTheme(DEFAULT_UI,GOBIDGROUP_DARK),signal:new AbortController().signal,terminalColumns:()=>100,
  ctl:{pause(){},resume(){},write(){assert.fail("Vault must not write to chat");},setOverlay(){},promptInput:async(label,options)=>{
   prompts.push({label,options});assert.ok(inputs.length,"Unexpected private prompt");return inputs.shift()!;
  }},
 };
 return {opts,choose,store,frames,prompts};
}

test("empty vault uses the MCP selector style, with a visible selected add action and guided private inputs",async t=>{
 const secret="private-value-not-for-chat";
 const f=fixture(t,["\0add",(opts:Request,store:ProjectVault)=>{
  assert.deepEqual(store.names(),[]);assert.match(opts.title,/3\/3/);assert.ok(!JSON.stringify(opts).includes(secret));return opts.options.find(row=>row.value==="save");
 },null],["API_TOKEN",secret]);
 await showVaultMenu(f.opts,f.choose);
 assert.equal(f.store.resolve({TOKEN:"API_TOKEN"}).TOKEN,secret);
 assert.match(f.prompts[0]!.options!.panelTitle!,/1\/3/);assert.match(f.prompts[1]!.options!.panelTitle!,/2\/3/);
 assert.equal(f.prompts[1]!.options!.secret,true);assert.equal(f.prompts[1]!.options!.initialValue,undefined);
 assert.equal(f.frames[0]!.options[0]!.value,"\0add");assert.equal(f.frames[0]!.coloredRows,true);
 for(const columns of [30,48,80,120]) {
  const rows=renderSelector({...f.frames[0]!,index:0,columns,rows:24,pageSize:12});
  assert.match(plainText(rows.join("\n")),/Vault/);assert.ok(!plainText(rows.join("\n")).includes(secret));
  for(const row of rows)assert.ok(terminalWidth(row)<columns);
 }
 assert.ok(!JSON.stringify(f.frames).includes(secret));assert.match(f.frames.at(-1)!.hint!,/API_TOKEN/);
});

test("cancelling at a private field or the final confirmation never saves",async t=>{
 for(const [inputs,actions] of [ [["TOKEN",null],["\0add",null]], [["TOKEN","discard-me"],["\0add","cancel",null]] ] as const) {
  const f=fixture(t,[...actions],[...inputs]);await showVaultMenu(f.opts,f.choose);assert.deepEqual(f.store.names(),[]);
 }
});

test("invalid names stay in the first guided step and values can be edited before save",async t=>{
 const f=fixture(t,["\0add","edit","save",null],["bad name","TOKEN","old-draft","final-private-value"]);
 await showVaultMenu(f.opts,f.choose);
 assert.match(f.prompts[1]!.options!.panelTitle!,/1\/3/);assert.ok(f.prompts[1]!.options!.hint);
 assert.equal(f.prompts[3]!.options!.initialValue,undefined);
 assert.equal(f.store.resolve({A:"TOKEN"}).A,"final-private-value");
});

test("updating a variable confirms replacement; deletion defaults to keeping it",async t=>{
 const f=fixture(t,["TOKEN","update","save","TOKEN","delete",false,"TOKEN","delete",true,null],["replacement"]);
 f.store.set("TOKEN","old-private-value");await showVaultMenu(f.opts,f.choose);
 assert.equal(f.prompts.length,1);assert.equal(f.prompts[0]!.options!.secret,true);
 const confirmations=f.frames.filter(frame=>frame.options.some(row=>row.value===false));
 assert.equal(confirmations.length,2);assert.equal(confirmations[0]!.options[0]!.value,false);
 assert.deepEqual(f.store.names(),[]);
 assert.ok(!JSON.stringify(f.frames).includes("old-private-value"));assert.ok(!JSON.stringify(f.frames).includes("replacement"));
});

test("usage examples contain only a name and never retrieve its value",async t=>{
 const f=fixture(t,["TOKEN","usage","close",null]);f.store.set("TOKEN","hidden-private-value");
 await showVaultMenu(f.opts,f.choose);
 assert.match(JSON.stringify(f.frames),/TOKEN/);assert.match(JSON.stringify(f.frames),/\.env/);
 assert.ok(!JSON.stringify(f.frames).includes("hidden-private-value"));
});

test("vault aliases remain discoverable and only argument-free panels can open during a turn",()=>{
 assert.ok(BUILTIN_COMMANDS.some(command=>command.name==="voult"&&command.aliases?.includes("vault")));
 assert.equal(liveCommandAllowed("/voult"),true);assert.equal(liveCommandAllowed("/vault"),true);assert.equal(liveCommandAllowed("/voult TOKEN value"),false);
});

test("passwords and ordinary values are accepted unchanged; name guidance never retains an invalid password-like label",async t=>{
 const password="spaces !@$%:='\" è\nsecond line";
 const f=fixture(t,["\0add","save",null],["not-a-variable!","SISTER_PASSWORD",password]);
 await showVaultMenu(f.opts,f.choose);
 assert.equal(f.prompts[1]!.options!.initialValue,"");
 assert.match(f.prompts[1]!.options!.hint!,/SISTER_PASSWORD/);
 assert.equal(f.prompts[2]!.options!.secret,true);
 assert.match(f.prompts[2]!.options!.hint!,/Simboli|Symbols/);
 assert.equal(f.store.resolve({PASSWORD:"SISTER_PASSWORD"}).PASSWORD,password);
 assert.ok(!JSON.stringify(f.frames).includes(password));
});
