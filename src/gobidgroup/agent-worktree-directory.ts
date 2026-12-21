import {realpathSync,existsSync} from 'node:fs';
import {dirname,isAbsolute,relative,resolve,sep} from 'node:path';
import type {HostFilePolicy} from '../core/types.js';
import {agentDirectory} from '../core/agent-directory.js';
import {runGit} from './worktree.js';
const inside=(root:string,path:string)=>{const rel=relative(root,path);return !isAbsolute(rel)&&rel!=='..'&&!rel.startsWith('..'+sep);};
export function customWorktreeDirectoryOffset(root:string,cwd:string):string{
 root=realpathSync.native(root);cwd=realpathSync.native(cwd);
 if(!inside(root,cwd))throw Error('La directory agente deve appartenere alla sorgente del workspace isolato');
 return relative(root,cwd);
}

export async function worktreeDirectoryOffset(root:string,cwd:string,base:string,signal:AbortSignal):Promise<string>{
 root=realpathSync.native(root);cwd=realpathSync.native(cwd);
 if(!inside(root,cwd))throw new Error('La directory agente deve appartenere al repository isolato');
 const offset=relative(root,cwd);if(!offset)return '';
 const path=offset.split(sep).join('/');
 const result=await runGit(root,['ls-tree','-dz','--full-tree',base,'--',path],signal);
 if(result.code||!result.stdout.split('\0').some(entry=>entry.startsWith('040000 tree ')&&entry.endsWith('\t'+path)))throw new Error('Directory agente assente nel ramo base del worktree: '+path);
 return offset;
}

export function isolatedAgentDirectory(worktree:string,offset:string):string{
 return agentDirectory(resolve(worktree,offset),{cwd:worktree,fsRoots:[]});
}

export function isolatedFilePolicy(root:string,worktree:string,policy?:HostFilePolicy):HostFilePolicy{
 const source=realpathSync.native(root),target=realpathSync.native(worktree);
 return {...policy,access:(path,mode)=>{
  policy?.access?.(path,mode);
  if(mode!=='write')return;
  const absolute=resolve(path);
  let ancestor=absolute;
  while(!existsSync(ancestor)&&dirname(ancestor)!==ancestor)ancestor=dirname(ancestor);
  const canonical=resolve(realpathSync.native(ancestor),relative(ancestor,absolute));
  if(inside(source,canonical)&&!inside(target,canonical))throw new Error('Collaboratore isolato: scrivi nella tua copia '+target+', non nel progetto originale '+source);
 }};
}

export function isolatedAgentRoots(root:string,worktree:string,primary:string,extra:readonly string[]):readonly string[]{
 const source=realpathSync.native(root),target=realpathSync.native(worktree);
 return [...new Set([primary,...extra].flatMap(path=>{
  const canonical=realpathSync.native(path);
  if(!inside(source,canonical))return [canonical];
  const mapped=resolve(target,relative(source,canonical));
  return existsSync(mapped)?[agentDirectory(mapped,{cwd:target,fsRoots:[]})]:[];
 }))];
}
