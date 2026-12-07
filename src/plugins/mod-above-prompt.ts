import {withModClients} from "./mod-client-pane.js";
import type {ExtensionApi,ExtensionContext,ExtensionPane} from '../extensions/types.js';
import type {MiddlewareRegistry} from '../extensions/middleware.js';
import type {ModStateRegistry} from './mod-state.js';
import {resolveModUiElements} from './mod-ui-tree.js';
type Data=Record<string,unknown>;
const invalidations=new WeakMap<MiddlewareRegistry,Set<()=>void>>();
export function invalidateAbovePrompt(registry:MiddlewareRegistry|undefined):void{if(registry)for(const listener of invalidations.get(registry)??[])listener();}
export function subscribeModUiInvalidation(registry:MiddlewareRegistry,listener:()=>void,signal:AbortSignal):()=>void{
 let entries=invalidations.get(registry);if(!entries){entries=new Set();invalidations.set(registry,entries);}
 const remove=()=>{entries!.delete(listener);signal.removeEventListener('abort',remove);};
 if(!signal.aborted){entries.add(listener);signal.addEventListener('abort',remove,{once:true});}return remove;
}
export function createModAbovePrompt(options:{plugin:string;api:ExtensionApi;lifetime:AbortSignal;state:ModStateRegistry;setElements(component:string,table:Data):void;invoke(event:string,input:Data,ctx:ExtensionContext,core?:()=>Promise<unknown>):Promise<unknown>}){
 let band:ExtensionPane|undefined,sessionId:string|undefined;const listeners=new Set<()=>void>();
 const changed=()=>{for(const listener of listeners)listener();};
 const registry=options.api.middleware?.registry;
 if(registry){let entries=invalidations.get(registry);if(!entries){entries=new Set();invalidations.set(registry,entries);}entries.add(changed);options.lifetime.addEventListener('abort',()=>entries!.delete(changed),{once:true});}
 options.lifetime.addEventListener('abort',()=>band?.close(),{once:true});
 const ensure=(ctx:ExtensionContext):void=>{
  if(options.lifetime.aborted||ctx.mode!=='tui'||!ctx.ui.setAbovePrompt)return;
  const owner=ctx.createToolContext?.(options.lifetime),id=owner?.sessionId;if(!id)return;
  if(band&&!band.signal.aborted&&sessionId===id)return;
  band?.close();sessionId=id;const controller=new AbortController(),signal=AbortSignal.any([options.lifetime,controller.signal,...(owner?[owner.signal]:[])]);
  const events={surface:'terminal',component:'AbovePrompt',requestId:'above-prompt'};
  const context={...ctx,signal};let resolved:unknown;
  const check=()=>{signal.throwIfAborted();if(ctx.createToolContext?.(options.lifetime).sessionId!==id)throw new Error('La conversazione della fascia mod è cambiata');};
  const release=options.state.subscribeSession(id,changed,signal);
  const pane:ExtensionPane=withModClients({id:options.plugin+':AbovePrompt',title:'',signal,
   render:async(columns,rows,state)=>{
    check();if(!resolved)resolved=await options.invoke('ui.resolve',events,context,async()=>resolveModUiElements(events));
    if(!resolved||typeof resolved!=='object'||Object.keys(resolved).length>128||Object.values(resolved).some(value=>typeof value!=='function'))throw new Error('Tabella elementi AbovePrompt non valida');
    options.setElements('AbovePrompt',resolved as Data);
    const props={hasSurvey:false,isWorking:state?.isWorking??false,maxRows:rows,bodyColumns:columns,isFocused:state?.isFocused??false,scroll:{offset:state?.scroll??0,bodyRows:rows},view:state?.view??{}};
    const tree=await options.invoke('ui.render',{...events,viewport:{columns,rows,isFullscreen:false},props},context,async()=>null);check();return tree;
   },
   invoke:async(event,key,value,callback)=>{
    check();if(callback!==undefined&&typeof callback!=='function')throw new Error('Callback AbovePrompt non valida');
    await options.invoke('ui.'+event,{...events,element:key,key,value},context,async()=>{check();return typeof callback==='function'?callback(value):undefined;});check();changed();
   },subscribe:listener=>{listeners.add(listener);return()=>listeners.delete(listener);},
   close:()=>{if(controller.signal.aborted)return;controller.abort();release();listeners.clear();if(band===pane)band=undefined;}
  },events);
  band=pane;signal.addEventListener('abort',()=>pane.close(),{once:true});ctx.ui.setAbovePrompt(pane);
 };
 return{ensure};
}
