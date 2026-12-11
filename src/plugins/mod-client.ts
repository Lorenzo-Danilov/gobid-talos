import {runInNewContext} from 'node:vm';
import {pathToFileURL} from 'node:url';
import {join} from 'node:path';
import {Fragment,ClientRegion,resolveModUiElements,type ModUiChild,type ModUiElement} from './mod-ui-tree.js';
import {clientData} from './mod-client-data.js';
type Data=Record<string,unknown>;
export interface ClientOwner{readonly plugin:string;readonly root:string;readonly modules:ReadonlyMap<string,string>;readonly signal:AbortSignal;send(event:Data,signal:AbortSignal):Promise<unknown>}
const owners=new WeakMap<object,ClientOwner>();
export function ownedClient(node:ModUiElement,owner:ClientOwner):ModUiElement{owners.set(node,owner);return node;}
export function clientOwner(node:object):ClientOwner|undefined{return owners.get(node);}
const callbacks=new WeakSet<Function>();
export const isClientCallback=(value:unknown):value is (...args:unknown[])=>unknown=>typeof value==='function'&&callbacks.has(value);
const call=(fn:Function,args:unknown[]):unknown=>{
 const value=runInNewContext('fn(...args)',{fn,args},{timeout:1000});
 if(value&&typeof value.then==='function'){Promise.resolve(value).catch(()=>{});throw new Error('Le callback Client devono essere sincrone');}
 return value;
};

export class ModClient{
 private readonly controller=new AbortController();readonly signal:AbortSignal;
 private draw:Function|undefined;private state:unknown;private props:unknown;private columns=0;private rows=0;
 private keyListener:Function|undefined;private pointerListener:Function|undefined;
 private readonly timers=new Set<ReturnType<typeof setInterval>>();
 private frame:ReturnType<typeof setImmediate>|undefined;private posted:unknown;private hasPost=false;private posting=false;
 private loop=0;private inRender=false;private changedState=false;private revision=0;private fault='';private readonly surface:Data;
 readonly module:string;
 constructor(readonly key:string,readonly owner:ClientOwner,readonly events:Data,signal:AbortSignal,private readonly changed:()=>void){
  this.signal=AbortSignal.any([signal,owner.signal,this.controller.signal]);
  this.module=String(events.module);
  const self=this;
  const elements={...resolveModUiElements({surface:'terminal',component:'Pane'})};delete elements.Client;delete elements.Raster;delete elements.Image;delete elements.Progress;
  this.surface=Object.freeze({elements:Object.freeze(elements),get state(){return self.state;},get columns(){return self.columns;},get rows(){return self.rows;},
   setState:(next:unknown)=>{this.check();this.state=next;if(this.inRender)this.changedState=true;else this.loop=0;this.schedule();},
   every:(ms:number,fn:Function)=>{this.check();if(!Number.isFinite(ms)||ms<0||ms>2147483647||typeof fn!=='function'||this.timers.size>=32)throw new Error('Timer Client non valido');
    const timer=setInterval(()=>this.perform(fn,[]),Math.max(16,ms));timer.unref?.();this.timers.add(timer);return()=>{clearInterval(timer);this.timers.delete(timer);};},
   onKey:(fn:Function)=>{this.check();if(typeof fn!=='function')throw new Error('Listener Client non valido');this.keyListener=fn;return()=>{if(this.keyListener===fn)this.keyListener=undefined;};},
   onPointer:(fn:Function)=>{this.check();if(typeof fn!=='function')throw new Error('Listener Client non valido');this.pointerListener=fn;return()=>{if(this.pointerListener===fn)this.pointerListener=undefined;};},
   post:(data:unknown)=>{this.check();this.posted=clientData(data);this.hasPost=true;this.schedule();}
  });
  this.signal.addEventListener('abort',()=>this.dispose(),{once:true});
 }
 async load():Promise<void>{
  try{
  const path=this.owner.modules.get(this.module);if(!path)throw new Error('Client.module deve essere un percorso letterale dichiarato nel plugin');
  const module=await import(pathToFileURL(join(this.owner.root,path)).href);this.check();
  const candidates=Object.entries(module).filter(([name,value])=>/^[A-Z]/.test(name)&&typeof value==='function');
  this.draw=typeof module.default==='function'?module.default:candidates.length===1?candidates[0]![1] as Function:undefined;
  if(!this.draw)throw new Error('Il modulo Client richiede un default export o un unico componente PascalCase');
  }catch(error){if(this.signal.aborted)throw error;this.fail(error);}
 }
 private check():void{this.signal.throwIfAborted();if(this.fault)throw new Error(this.fault);}
 private schedule():void{if(this.signal.aborted||this.frame)return;this.frame=setImmediate(()=>{this.frame=undefined;if(!this.signal.aborted){this.changed();void this.flush();}});this.frame.unref?.();}
 private async flush():Promise<void>{
  if(!this.hasPost||this.posting||this.signal.aborted)return;
  const data=this.posted,revision=this.revision;this.hasPost=false;this.posting=true;
  try{const result=await this.owner.send({...this.events,module:this.owner.modules.get(this.module),element:this.key,data},this.signal) as Data;
   if(!this.signal.aborted&&revision===this.revision&&result&&Object.hasOwn(result,'props')){this.props=clientData(result.props);this.loop=0;this.schedule();}
  }catch(error){if(!this.signal.aborted)this.fail(error);}
  finally{this.posting=false;if(this.hasPost)this.schedule();}
 }
 private fail(error:unknown):void{this.fault=String(error);this.dispose();this.changed();}
 private perform(fn:Function,args:unknown[]):unknown{if(this.signal.aborted)return;try{this.loop=0;const result=call(fn,args);this.schedule();return result;}catch(error){this.fail(error);}}
 update(props:unknown):void{this.check();this.props=clientData(props??null);this.revision++;this.loop=0;}
 resize(columns:number,rows:number):void{if(this.columns===columns&&this.rows===rows||this.signal.aborted)return;this.columns=columns;this.rows=rows;this.loop=0;this.schedule();}
 render(layout:Data):ModUiChild{
  if(this.fault)return {type:'Text',props:{color:'red',children:'Client: '+this.fault}};
  this.check();if(!this.draw)throw new Error('Modulo Client non caricato');
  try{
   this.changedState=false;this.inRender=true;
   const tree=call(this.draw,[this.props,this.surface]) as ModUiChild;
   this.inRender=false;if(this.changedState&&++this.loop>=3)throw new Error('Loop di rendering Client');
   let visited=0;
   const clone=(child:ModUiChild,depth=0):ModUiChild=>{
    if(++visited>1000||depth>20)throw new Error('Albero Client oltre i limiti');
    if(Array.isArray(child))return child.map(value=>clone(value,depth+1));
    if(!child||typeof child!=='object')return child;
    const node=child as ModUiElement;if(node.type==='Client'||node.type===ClientRegion)throw new Error('Client annidato non consentito');
    if(node.type!==Fragment&&!['Box','Text','Button','Input','Select','Link','Markdown','Code'].includes(String(node.type)))throw new Error('Elemento Client non supportato');
    const props:Data={...node.props};
    for(const [key,value]of Object.entries(props))if(typeof value==='function'){
     if(!['onPress','onSubmit','onInput','onChange','onSelect'].includes(key))throw new Error('Callback Client non supportata');
     const callback=(...args:unknown[])=>this.perform(value,args);callbacks.add(callback);props[key]=callback;
    }
    if(props.key!==undefined||['Button','Input','Select','Link'].includes(String(node.type)))props.key='client:'+this.owner.plugin+':'+this.key+':'+(props.key??visited);
    if(props.children!==undefined)props.children=clone(props.children as ModUiChild,depth+1);
    return {type:node.type,props};
   };
   return {type:ClientRegion,props:{...layout,key:'client-region:'+this.owner.plugin+':'+this.key,children:clone(tree),
    onClientKey:(event:unknown)=>{if(!this.keyListener)return false;this.perform(this.keyListener,[event]);return true;},
    onClientPointer:(event:unknown)=>{if(this.pointerListener)this.perform(this.pointerListener,[event]);},
    onClientLayout:(columns:number,rows:number)=>this.resize(columns,rows)}};
  }catch(error){this.inRender=false;this.fail(error);return this.render(layout);}
 }
 dispose():void{if(!this.controller.signal.aborted)this.controller.abort();if(this.frame)clearImmediate(this.frame);this.frame=undefined;for(const timer of this.timers)clearInterval(timer);this.timers.clear();this.keyListener=undefined;this.pointerListener=undefined;this.hasPost=false;}
}
