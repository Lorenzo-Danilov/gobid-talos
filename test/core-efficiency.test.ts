import {test} from 'node:test';
import assert from 'node:assert/strict';
import {appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, statSync, unlinkSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {RewindStore} from '../src/core/rewind.js';
import {Session, listSessions, latestSessionId, clearSessionSummaryCache, SESSION_SUMMARIES_FILE} from '../src/core/session.js';
import {loadPermissionRules} from '../src/core/permission-rules.js';
import {estimateToolDefinitionTokens} from '../src/core/compaction.js';
import type {Message, ToolDef} from '../src/core/types.js';

const identity=(file:string)=>{const st=statSync(file,{bigint:true});return `${st.ino}:${st.mtimeNs}`;};
const user=(text:string):Message=>({role:'user',content:[{type:'text',text}]});

test('rewind: one manifest write per tracked change, none for repeated or untracked calls',()=>{
 const cwd=mkdtempSync(join(tmpdir(),'talos-rw-')),sessions=join(cwd,'.s');mkdirSync(sessions);
 const file=join(cwd,'a.txt');writeFileSync(file,'uno');
 const store=new RewindStore(cwd,sessions,'sess');store.begin(null,'primo');
 const manifest=join(sessions,'.rewind','sess','index.json');
 store.before(file);const afterBefore=identity(manifest);
 store.before(file);assert.equal(identity(manifest),afterBefore,'before ripetuto non deve riscrivere');
 writeFileSync(file,'due');store.after(file);const afterAfter=identity(manifest);assert.notEqual(afterAfter,afterBefore);
 store.after(file);assert.equal(identity(manifest),afterAfter,'after senza cambiamenti non deve riscrivere');
 const untracked=join(cwd,'b.txt');writeFileSync(untracked,'x');store.after(untracked);assert.equal(identity(manifest),afterAfter);
 store.finish('h1');const finished=identity(manifest);store.finish('h1');assert.equal(identity(manifest),finished);
 const [checkpoint]=store.list();assert.equal(checkpoint!.endHead,'h1');
 const entry=Object.values(checkpoint!.files)[0]!;assert.ok(entry.before&&entry.after&&entry.before!==entry.after);
 store.restore(checkpoint!.id);assert.equal(readFileSync(file,'utf8'),'uno');
 assert.deepEqual(readdirSync(join(sessions,'.rewind','sess')).filter(name=>name.endsWith('.bin')),[]);
});

test('rewind: the snapshot folder is swept on a new manifest and when checkpoints drop out, not every turn',()=>{
 const cwd=mkdtempSync(join(tmpdir(),'talos-rw2-')),sessions=join(cwd,'.s'),dir=join(sessions,'.rewind','sess');mkdirSync(dir,{recursive:true});
 writeFileSync(join(dir,'orfano-vecchio.bin'),'x');
 const file=join(cwd,'a.txt');writeFileSync(file,'v0');
 const first=new RewindStore(cwd,sessions,'sess');first.begin(null,'t0');
 assert.equal(existsSync(join(dir,'orfano-vecchio.bin')),false,'manifest nuovo: resti di un processo interrotto rimossi');
 first.before(file);
 writeFileSync(join(dir,'orfano-recente.bin'),'x');
 const second=new RewindStore(cwd,sessions,'sess');second.begin(null,'t1');
 assert.equal(existsSync(join(dir,'orfano-recente.bin')),true,'nessuna scansione a un turno qualsiasi');
 for(let turn=2;turn<=100;turn++)new RewindStore(cwd,sessions,'sess').begin(null,'t'+turn);
 assert.equal(new RewindStore(cwd,sessions,'sess').list().length,100);
 const bins=readdirSync(dir).filter(name=>name.endsWith('.bin'));
 assert.deepEqual(bins,[],'il checkpoint con snapshot e\' uscito: cartella ripulita');
});

test('session summaries survive a restart on disk and follow size and mtime',()=>{
 const dir=mkdtempSync(join(tmpdir(),'talos-sum-'));
 const a=Session.create(dir,'alpha');a.append(user('crea il gestionale'));a.append(user('secondo'));
 const b=Session.create(dir,'beta');b.append(user('altro'));
 assert.equal(listSessions(dir).length,2);
 const index=join(dir,SESSION_SUMMARIES_FILE);assert.ok(existsSync(index));
 clearSessionSummaryCache();
 const saved=JSON.parse(readFileSync(index,'utf8'));saved.sessions['alpha.jsonl'].summary.preview='DAL_DISCO';writeFileSync(index,JSON.stringify(saved));
 const cached=listSessions(dir).find(item=>item.id==='alpha');
 assert.equal(cached?.preview,'DAL_DISCO','riassunto letto dal disco, non dal transcript');assert.equal(cached?.messages,2);
 clearSessionSummaryCache();a.append(user('terzo'));
 assert.equal(listSessions(dir).find(item=>item.id==='alpha')?.messages,3);
 assert.equal(latestSessionId(dir) !== undefined,true);
 clearSessionSummaryCache();
 const c=Session.create(dir,'gamma');c.append(user('nuova'));
 writeFileSync(join(dir,'beta.jsonl'),'');
 const list=listSessions(dir);assert.ok(list.some(item=>item.id==='gamma'));
 const stored=JSON.parse(readFileSync(index,'utf8')).sessions;assert.ok(stored['gamma.jsonl']);
});

test('transcript appends stay valid lines after an external partial write',()=>{
 const dir=mkdtempSync(join(tmpdir(),'talos-wr-'));
 const s=Session.create(dir,'w');s.append(user('uno'));s.append(user('due'));
 appendFileSync(join(dir,'w.jsonl'),'{"type":"usage","tokens":12');
 s.append(user('tre'));s.append(user('quattro'));
 const lines=readFileSync(join(dir,'w.jsonl'),'utf8').split('\n').filter(Boolean);
 assert.equal(lines.filter(line=>{try{JSON.parse(line);return true;}catch{return false;}}).length,lines.length-1);
 assert.deepEqual(Session.load(dir,'w').history().map(message=>(message.content[0] as {text:string}).text),['uno','due','tre','quattro']);
});

test('permission rules are cached per file version and reloaded on any change',()=>{
 const config=mkdtempSync(join(tmpdir(),'talos-perm-')),env={TALOS_CONFIG_DIR:config,HOME:config};
 const file=join(config,'permissions.json'),cwd=mkdtempSync(join(tmpdir(),'talos-perm-cwd-'));
 writeFileSync(file,JSON.stringify({permissions:{allow:['Bash(ls)'],deny:[]}}));
 const before=loadPermissionRules(env,cwd);assert.equal(before.allow.length,1);assert.deepEqual(loadPermissionRules(env,cwd),before);
 writeFileSync(file,JSON.stringify({permissions:{allow:[],deny:['Bash(ls)']}}).padEnd(statSync(file).size,' '));
 const after=loadPermissionRules(env,cwd);assert.equal(after.allow.length,0);assert.equal(after.deny.length,1);
 writeFileSync(file,'{non json');assert.throws(()=>loadPermissionRules(env,cwd));
 unlinkSync(file);assert.equal(loadPermissionRules(env,cwd).deny.length,0);
});

test('tool definition estimate is computed once per frozen registry snapshot',()=>{
 const tools=Object.freeze([{name:'a',description:'x'.repeat(400),inputSchema:{type:'object'}} as unknown as ToolDef]);
 const first=estimateToolDefinitionTokens(tools);assert.ok(first>100);assert.equal(estimateToolDefinitionTokens(tools),first);
 const mutable=[{name:'a',description:'x',inputSchema:{type:'object'}} as unknown as ToolDef];
 const small=estimateToolDefinitionTokens(mutable);mutable.push({name:'b',description:'y'.repeat(400),inputSchema:{}} as unknown as ToolDef);
 assert.ok(estimateToolDefinitionTokens(mutable)>small,'array modificabile: niente cache');
});
