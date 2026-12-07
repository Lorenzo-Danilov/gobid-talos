import type {Session} from '../core/session.js';
import type {ToolContext} from '../core/types.js';
import type {MiddlewareRegistry} from '../extensions/middleware.js';
import {subscribeModUiInvalidation} from '../plugins/mod-above-prompt.js';
import {ModChatRender} from './mod-chat-render.js';
import type {TuiTheme} from './branding.js';

export interface ReplaySite {component:string;requestId:string;props:Record<string,unknown>}
export type ReplayDecorator = (site:ReplaySite,native:(text?:string)=>string)=>string;
interface ReplayControl {
  isReplayConversation?(renderer:(columns:number)=>string):boolean;
  refreshReplayConversation?(renderer:(columns:number)=>string):void;
}
interface Options {
  registry:MiddlewareRegistry;
  current():Session;
  context(signal:AbortSignal):ToolContext|undefined;
  subscribe?(session:string,changed:()=>void,signal:AbortSignal):()=>void;
}
const hosts=new WeakMap<object,{options:Options;stop?:()=>void}>();
export function configureModReplay(control:object,options:Options):()=>void {
  hosts.get(control)?.stop?.();
  const host={options,stop:undefined as (()=>void)|undefined};hosts.set(control,host);
  return ()=>{host.stop?.();if(hosts.get(control)===host)hosts.delete(control);};
}
export function modReplayRenderer(session:Session,control:ReplayControl,theme:TuiTheme,
  native:(columns:number,decorate?:ReplayDecorator)=>string):(columns:number)=>string {
  const host=hosts.get(control);host?.stop?.();
  if(!host||!control.refreshReplayConversation)return columns=>native(columns);
  const lifetime=new AbortController(),head=session.head,cache=new Map<string,string>();
  let pass=new AbortController(),columns=0,version=0,scheduled=false,closed=false;
  let pending=new Map<string,{site:ReplaySite;native:(text?:string)=>string}>();
  const alive=()=>!closed&&!lifetime.signal.aborted&&host.options.current()===session&&session.head===head
    &&(control.isReplayConversation?.(renderer)??true);
  const stop=()=>{if(closed)return;closed=true;lifetime.abort();pass.abort();cache.clear();pending.clear();for(const release of releases)release();};
  const invalidate=()=>{
    if(!alive()){stop();return;}
    version++;pass.abort();pass=new AbortController();cache.clear();pending.clear();
    control.refreshReplayConversation?.(renderer);
  };
  const schedule=()=>{
    if(scheduled)return;scheduled=true;
    queueMicrotask(()=>{scheduled=false;void draw();});
  };
  const draw=async()=>{
    const generation=version,width=columns,signal=AbortSignal.any([lifetime.signal,pass.signal]);
    const work=[...pending];pending.clear();
    const drawing=new ModChatRender({registry:host.options.registry,signal,context:()=>host.options.context(signal),
      columns:()=>width,theme:()=>theme,alive,write:()=>{}});
    for(const [key,entry]of work){
      if(!alive()||signal.aborted||generation!==version)return;
      const result=await drawing.renderSite(entry.site);
      if(!alive()||signal.aborted||generation!==version)return;
      const text=result.event.type==='status'?result.event.label:undefined;
      cache.set(key,result.display!==undefined?'\n'+result.display+'\n':entry.native(text));
    }
    if(work.length&&alive()&&generation===version)control.refreshReplayConversation?.(renderer);
  };
  const renderer=(width:number):string=>{
    if(width!==columns){columns=width;version++;pass.abort();pass=new AbortController();cache.clear();pending.clear();}
    return native(width,(site,render)=>{
      if(!host.options.registry.matches('ui.render',{surface:'terminal',...site}))return render();
      const key=site.component+':'+site.requestId;
      if(cache.has(key))return cache.get(key)!;
      pending.set(key,{site,native:render});schedule();return render();
    });
  };
  const releases=[host.options.registry.subscribeChanges(invalidate),
    subscribeModUiInvalidation(host.options.registry,invalidate,lifetime.signal),
    host.options.subscribe?.(session.id,invalidate,lifetime.signal)??(()=>{})];
  host.stop=stop;
  return renderer;
}
