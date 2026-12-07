import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { applyPermissionStateUpdates, loadPermissionState, type PermissionState } from "../src/hooks/permission-state.js";
import { guardPermissionMode } from "../src/core/permission-policy.js";

test("permission modes and directories require explicit consent and persist only in their destination", async t => {
 const root=mkdtempSync(join(tmpdir(),'permission-state-'));t.after(()=>rmSync(root,{recursive:true,force:true}));
 const extra=join(root,'extra');mkdirSync(extra);const env={TALOS_CONFIG_DIR:join(root,'config')};
 let state:PermissionState={mode:'normal',roots:[]},prompts=0;
 const opts={env,cwd:root,trusted:true,get:()=>state,commit:async(next:PermissionState)=>{state=next},signal:new AbortController().signal,
 confirm:async()=>{prompts++;return true},guard:(call:Parameters<typeof guardPermissionMode>[1])=>guardPermissionMode(state.mode,call)};
 await assert.rejects(applyPermissionStateUpdates({...opts,confirm:async()=>false,values:[{type:'setMode',mode:'bypassPermissions',destination:'session'}]}),/non autorizzato/);
 assert.equal(state.mode,'normal');
 await applyPermissionStateUpdates({...opts,values:[{type:'setMode',mode:'acceptEdits',destination:'userSettings'},{type:'addDirectories',directories:[extra],destination:'projectSettings'}]});
 assert.equal(prompts,1);assert.equal(state.mode,'acceptEdits');assert.deepEqual(state.roots,[extra]);
 assert.deepEqual(loadPermissionState(env,root,true),{mode:'acceptEdits',roots:[extra]});assert.deepEqual(loadPermissionState(env,root,false),{mode:'acceptEdits'});
 await applyPermissionStateUpdates({...opts,values:[{type:'removeDirectories',directories:[extra],destination:'project'},{type:'setMode',mode:'plan',destination:'session'}]});
 assert.equal(state.mode,'plan');assert.deepEqual(state.roots,[]);
 await assert.rejects(applyPermissionStateUpdates({...opts,values:[{type:'setMode',mode:'bypassPermissions',destination:'session'}]}),/Plan/);
 assert.deepEqual(loadPermissionState(env,root,true),{mode:'acceptEdits'});
});

test("runtime permission updates revalidate symlinks, reject untrusted scopes and roll back persistence on commit failure", async t=>{
 const root=mkdtempSync(join(tmpdir(),'permission-state-race-'));t.after(()=>rmSync(root,{recursive:true,force:true}));
 const a=join(root,'a'),b=join(root,'b'),alias=join(root,'alias');mkdirSync(a);mkdirSync(b);symlinkSync(a,alias);
 const env={TALOS_CONFIG_DIR:join(root,'config')},state:PermissionState={mode:'normal',roots:[]};
 const opts={env,cwd:root,trusted:true,get:()=>state,commit:async()=>{},signal:new AbortController().signal,confirm:async()=>true};
 await assert.rejects(applyPermissionStateUpdates({...opts,values:[{type:'addDirectories',directories:[alias],destination:'session'}],confirm:async()=>{unlinkSync(alias);symlinkSync(b,alias);return true}}),/Directory cambiate/);
 await assert.rejects(applyPermissionStateUpdates({...opts,trusted:false,values:[{type:'setMode',mode:'auto',destination:'project'}]}),/non fidato/);
 await assert.rejects(applyPermissionStateUpdates({...opts,values:[{type:'setMode',mode:'auto',destination:'user'}],commit:async()=>{throw Error('MCP failed')}}),/MCP failed/);
 assert.deepEqual(loadPermissionState(env,root,true),{});assert.equal(state.mode,'normal');
});
