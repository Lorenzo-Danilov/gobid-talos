import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,rmSync,symlinkSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {agentDirectory} from '../src/core/agent-directory.js';

test('agent directories stay inside canonical authorized roots',t=>{
 const base=mkdtempSync(join(tmpdir(),'agent-cwd-'));t.after(()=>rmSync(base,{recursive:true,force:true}));
 const cwd=join(base,'project'),child=join(cwd,'child'),extra=join(base,'extra'),outside=join(base,'project-other');
 for(const dir of [cwd,child,extra,outside])mkdirSync(dir,{recursive:true});
 const ctx={cwd,fsRoots:[extra]};
 assert.equal(agentDirectory(undefined,ctx),cwd);
 assert.equal(agentDirectory('child',ctx),child);
 assert.equal(agentDirectory(extra,ctx),extra);
 assert.throws(()=>agentDirectory(outside,ctx),/fuori/);
 assert.throws(()=>agentDirectory('..',ctx),/fuori/);
 symlinkSync(outside,join(cwd,'escape'),'dir');
 assert.throws(()=>agentDirectory('escape',ctx),/fuori/);
 writeFileSync(join(cwd,'file'),'text');
 assert.throws(()=>agentDirectory('file',ctx),/cartella/);
 for(const value of ['',null,{},'a\0b'])assert.throws(()=>agentDirectory(value,ctx),/non valida/);
 assert.equal(agentDirectory('child',{...ctx,executionTarget:{kind:'ssh',host:'host',platform:process.platform==='win32'?'windows':process.platform==='darwin'?'macos':'linux'}}),child);
 assert.throws(()=>agentDirectory('.',{...ctx,executionTarget:{kind:'ssh',host:'host',platform:process.platform==='win32'?'linux':'windows'}}),/piattaforma/);
});

test('runtime-hosted remote targets retain canonical directory confinement',t=>{
 const root=mkdtempSync(join(tmpdir(),'hosted-agent-cwd-'));t.after(()=>rmSync(root,{recursive:true,force:true}));
 const cwd=join(root,'repo'),child=join(cwd,'child');mkdirSync(child,{recursive:true});
 const platform=process.platform==='win32'?'windows':process.platform==='darwin'?'macos':'linux';
 const targets:any[]=[{kind:'ssh',host:'runtime',platform}];
 if(platform==='linux')targets.push({kind:'wsl',distro:'Ubuntu',platform:'linux'},{kind:'container',containerId:'worker',platform:'linux',parent:{kind:'local',platform:'linux'}});
 for(const executionTarget of targets){
  assert.equal(agentDirectory('child',{cwd,fsRoots:[],executionTarget}),child);
  assert.throws(()=>agentDirectory('..',{cwd,fsRoots:[],executionTarget}),/fuori/);
  assert.throws(()=>agentDirectory('missing',{cwd,fsRoots:[],executionTarget}));
 }
});
