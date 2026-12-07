import assert from 'node:assert/strict';
import fs from 'node:fs';
import {syncBuiltinESMExports} from 'node:module';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {SessionStartEffects} from '../dist/hooks/session-start.js';
const root=fs.mkdtempSync(join(tmpdir(),'talos-watch-rollback-'));
const originalWatch=fs.watch,changes=[];
const effects=new SessionStartEffects({cwd:()=>root,roots:()=>[],session:()=> 'watch-smoke',empty:()=>false,reloadSkills:()=>{},
 host:{hasHandlers:()=>true,emit:async(_event,payload)=>{changes.push(payload.data.path);return [];}}});
const signal=new AbortController().signal;
const apply=paths=>effects.apply({sessionStart:{watchPaths:paths}},{session_id:'watch-smoke',source:'cwd_changed'},signal);
try{
 const paths=['old','staged','failure'].map(name=>join(root,name));for(const path of paths)fs.writeFileSync(path,'initial');
 await apply([paths[0]]);
 let calls=0,closed=0;
 fs.watch=(...args)=>{
  if(++calls===2)throw Object.assign(new Error('simulated watch resource exhaustion'),{code:'ENOSPC'});
  const watcher=originalWatch(...args),close=watcher.close.bind(watcher);
  watcher.close=()=>{closed++;return close();};return watcher;
 };syncBuiltinESMExports();
 await assert.rejects(apply(paths.slice(1)),/resource exhaustion/);
 assert.equal(calls,2);assert.equal(closed,1,'staged watcher must close after failure');
 fs.watch=originalWatch;syncBuiltinESMExports();
 fs.writeFileSync(paths[0],'retained');fs.writeFileSync(paths[1],'rolled back');
 for(let i=0;i<40&&!changes.length;i++)await new Promise(resolve=>setTimeout(resolve,20));
 assert.deepEqual(changes,[paths[0]]);
 await apply(paths.slice(1));changes.length=0;
 fs.writeFileSync(paths[0],'removed');fs.writeFileSync(paths[1],'committed');
 for(let i=0;i<40&&!changes.length;i++)await new Promise(resolve=>setTimeout(resolve,20));
 assert.deepEqual(changes,[paths[1]]);
 console.log('PASS compiled Node CwdChanged watcher rollback, cleanup and replacement');
}finally{fs.watch=originalWatch;syncBuiltinESMExports();effects.close();fs.rmSync(root,{recursive:true,force:true});}
