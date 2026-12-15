import {existsSync,lstatSync,mkdirSync,realpathSync,statSync} from 'node:fs';
import {isAbsolute,resolve,join,dirname,relative,sep} from 'node:path';
import {createHash} from 'node:crypto';
import {readConfigObject,updateConfigObject} from '../core/config-storage.js';
import type {HookHost} from '../hooks/scoped.js';
import type {ToolContext} from '../core/types.js';
import type {GitResult} from './worktree.js';
export interface CustomWorktreeOptions {root:string;dir:string;branch:string;base:string;host:HookHost;signal:AbortSignal;confirm:ToolContext['confirm']}
const contains=(root:string,path:string)=>{const part=relative(root,path);return !isAbsolute(part)&&part!=='..'&&!part.startsWith('..'+sep);};
function present(path:string):boolean{
 try{lstatSync(path);return true;}catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')return false;throw error;}
}
function canonicalHookPath(path:string):string{
 if(!isAbsolute(path)||/[\x00-\x1f\x7f]/.test(path))throw Error('Percorso workspace hook non valido');
 const full=realpathSync.native(path);
 if(full!==resolve(path)||lstatSync(path).isSymbolicLink()||!statSync(full).isDirectory())throw Error('Workspace hook non valido o con symlink');
 return full;
}
function hookRecordFile(root:string,dir:string):string{
 const file=join(canonicalHookPath(realpathSync.native(root)),'.talos','worktrees',createHash('sha256').update(resolve(dir)).digest('hex')+'.json');
 for(let path=file;;path=dirname(path)){
  if(present(path)&&lstatSync(path).isSymbolicLink())throw Error('Symlink nel registro ownership workspace');
  if(dirname(path)===path)break;
 }
 return file;
}
export async function createCustomWorktree(opts:CustomWorktreeOptions):Promise<GitResult&{dir:string;backend:'hook'}>{
 let dir=opts.dir;
 try{
  opts.signal.throwIfAborted();const root=canonicalHookPath(realpathSync.native(opts.root));
  if(present(dir))throw Error('Il percorso workspace esiste già: conservato');
  const outcomes=await opts.host.emit('lifecycle',{event:'WorktreeCreate',data:{name:opts.branch,branch:opts.branch,base:opts.base,worktree_path:dir,source_root:root,backend:'hook'},signal:opts.signal});
  opts.signal.throwIfAborted();const blocked=outcomes.find(value=>value.block);if(blocked)throw Error(blocked.reason??'WorktreeCreate fallito');
  const paths=[...new Set(outcomes.flatMap(value=>value.worktreePath?[value.worktreePath]:[]))];
  if(paths.length!==1)throw Error('WorktreeCreate deve restituire un solo workspace: nessun fallback nella directory condivisa');
  dir=canonicalHookPath(paths[0]!);
  if(contains(dir,root))throw Error('Il workspace hook non può essere la sorgente o un suo antenato');
  if(dir!==resolve(opts.dir)&&!await opts.confirm('hook worktree','Adottare il workspace alternativo creato dall’hook: '+dir,opts.signal))throw Error('Workspace alternativo non autorizzato; conservato');
  opts.signal.throwIfAborted();canonicalHookPath(dir);
  const file=hookRecordFile(root,dir);mkdirSync(dirname(file),{recursive:true,mode:0o700});
  const identity=statSync(dir);
  updateConfigObject(file,previous=>{if(previous.owned===true)throw Error('Ownership workspace già registrata');return {owned:true,backend:'hook',root,dir,name:opts.branch,dev:identity.dev,ino:identity.ino,createdAt:new Date().toISOString()};});
  return {code:0,stdout:dir,stderr:'',dir,backend:'hook'};
 }catch(error){return {code:1,stdout:'',stderr:String(error),dir,backend:'hook'};}
}
export function hasCustomWorktree(root:string,dir:string):boolean{
 if(!existsSync(join(root,'.talos','worktrees')))return false;
 return readConfigObject(hookRecordFile(root,dir)).backend==='hook';
}
export async function removeCustomWorktree(root:string,dir:string,host:HookHost,signal:AbortSignal):Promise<GitResult>{
 try{
  signal.throwIfAborted();root=canonicalHookPath(realpathSync.native(root));const file=hookRecordFile(root,dir),record=readConfigObject(file);
  if(record.owned!==true||record.backend!=='hook'||record.root!==root||record.dir!==resolve(dir))throw Error('Workspace senza ownership Talos: non rimosso');
  const before=statSync(canonicalHookPath(dir));
  if(record.dev!==before.dev||record.ino!==before.ino)throw Error('Identità workspace cambiata: risorse conservate');
  const outcomes=await host.emit('lifecycle',{event:'WorktreeRemove',data:{worktree_path:dir,source_root:root,name:record.name,backend:'hook'},signal});
  signal.throwIfAborted();if(outcomes.some(value=>value.block))throw Error('WorktreeRemove fallito: ownership conservata');
  if(present(dir))throw Error('WorktreeRemove non ha rimosso il workspace: nessuna cancellazione implicita');
  updateConfigObject(file,previous=>({...previous,owned:false,removedAt:new Date().toISOString()}));
  return {code:0,stdout:'',stderr:''};
 }catch(error){return {code:1,stdout:'',stderr:String(error)};}
}
