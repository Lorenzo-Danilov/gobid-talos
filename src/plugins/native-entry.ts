import {existsSync,mkdtempSync,rmSync,symlinkSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname,join,relative,sep} from 'node:path';
import {pathToFileURL} from 'node:url';
import {pluginPath} from './paths.js';
import {copyPluginDirectory} from './files.js';
import {preserveExtensionImports} from '../extensions/source-imports.js';
import {installModModuleLoader} from './mod-module-loader.js';
import type {PluginDescriptor} from './manifest.js';
import type {Extension,ExtensionApi} from '../extensions/types.js';

function untilAbort<T>(work:Promise<T>,signal:AbortSignal):Promise<T>{
 return new Promise((resolve,reject)=>{
  const aborted=()=>{signal.removeEventListener('abort',aborted);reject(signal.reason);};
  signal.addEventListener('abort',aborted,{once:true});
  work.then(value=>{signal.removeEventListener('abort',aborted);resolve(value);},error=>{signal.removeEventListener('abort',aborted);reject(error);});
  if(signal.aborted)aborted();
 });
}

export async function loadNativePluginEntry(plugin:PluginDescriptor,api:ExtensionApi,parentSignal:AbortSignal):Promise<void>{
 if(!plugin.entry)return;
 return loadNativeExtensionEntry(plugin.root,plugin.entry,api,parentSignal);
}

export async function loadNativeExtensionEntry(root:string,entryPath:string,api:ExtensionApi,parentSignal:AbortSignal,preserveExternalImports=false):Promise<void>{
 parentSignal.throwIfAborted();
 const owner=new AbortController(),signal=AbortSignal.any([parentSignal,owner.signal]);
 const entry=relative(root,pluginPath(root,relative(root,entryPath).split(sep).join('/')));
 const cache=mkdtempSync(join(tmpdir(),'talos-native-plugin-'));let released=false,releaseLoader=()=>{};
 const release=()=>{if(released)return;released=true;signal.removeEventListener('abort',release);owner.abort(new Error('Plugin nativo chiuso'));releaseLoader();rmSync(cache,{recursive:true,force:true});};
 signal.addEventListener('abort',release,{once:true});api.onDispose?.(release);
 const guarded=new Proxy(api,{get(target,key){
  const value=Reflect.get(target,key);
  if(typeof key!=='string'||! /^(?:register|on)/.test(key)||typeof value!=='function')return value;
  return (...args:unknown[])=>{signal.throwIfAborted();if(released)throw new Error('Plugin nativo chiuso');return Reflect.apply(value,target,args);};
 }});
 try{
  copyPluginDirectory(root,cache,[],false);
  if(preserveExternalImports)preserveExtensionImports(root,cache);
  let ancestor=root;
  while(true){
   const dependencies=join(ancestor,'node_modules');
   if(existsSync(dependencies)){symlinkSync(dependencies,join(cache,'node_modules'),process.platform==='win32'?'junction':'dir');break;}
   const parent=dirname(ancestor);if(parent===ancestor)break;ancestor=parent;
  }
  signal.throwIfAborted();releaseLoader=installModModuleLoader(cache);
  const loaded=await untilAbort(import(pathToFileURL(join(cache,entry)).href) as Promise<{default?:Extension}>,signal);
  signal.throwIfAborted();
  if(typeof loaded.default!=='function')throw new Error('L’estensione Talos deve esportare una funzione default.');
  await untilAbort(Promise.resolve(loaded.default(guarded)),signal);signal.throwIfAborted();
 }catch(error){release();throw error;}
}
