import {hiddenConversationMessage} from "../core/message-visibility.js";
import { randomUUID } from 'node:crypto';
import type { AgentEvent, ToolContext, ToolCallPart } from '../core/types.js';
import { hookToolContext } from '../hooks/tool-context.js';
import type { MiddlewareRegistry } from '../extensions/middleware.js';
import { Fragment, type ModUiChild, type ModUiElement } from '../plugins/mod-ui-tree.js';
import { renderModPaneBody } from './mod-pane-render.js';
import type { TuiTheme } from './branding.js';
import {oneLine,plainText} from './terminal-text.js';
import {ModToolGroup,type ToolGroupSite} from './mod-tool-group.js';

type Data=Record<string,unknown>;
export interface ChatDrawing {event:AgentEvent;display?:string;tree?:ModUiChild;groupTitle?:string;props?:Data}
const wrappers=new Set(['execute','tool_invoke','run_program','apply_patch','bash_output']);
export class ModChatRender {
  private tail=Promise.resolve();
  private queued=0;
  private text='';
  private calls=new Map<string,ToolCallPart>();
  private block=0;
  private groups=new ModToolGroup();
  constructor(private readonly options:{registry:MiddlewareRegistry;signal:AbortSignal;context():ToolContext|undefined;
    theme():TuiTheme;columns():number;alive():boolean;write(drawing:ChatDrawing):void}){}
  private site(event:AgentEvent):{component:string;requestId:string;props:Data}|undefined{
    if(event.type==='text')return {component:'AssistantMessage',requestId:'assistant-'+this.block,props:{text:event.delta,isFirstOfReply:this.block===0}};
    if(event.type==='user_message'&&hiddenConversationMessage({role:'user',content:[{type:'text',text:event.text}]}))return undefined;
    if(event.type==='user_message')return {component:'UserMessage',requestId:event.id,props:{text:event.text,origin:{kind:'composer'},isExpanded:false}};
    if(event.type==='tool_call'&&!wrappers.has(event.call.name))return {component:'ToolUse',requestId:event.call.id,props:{tool_use_id:event.call.id,tool:event.call.name,input:event.call.input,isRunning:true,isError:false}};
    if(event.type==='tool_result'){
      const call=this.calls.get(event.result.callId);
      if(call&&!wrappers.has(call.name))return {component:'ToolResult',requestId:event.result.callId,props:{tool_use_id:event.result.callId,tool:call.name,output:event.result.structuredContent??event.result.output,isError:!!event.result.isError}};
    }
    if(event.type==='status'&&!event.category){
      const spinner={component:'Spinner',requestId:'activity',props:{text:event.label,isRunning:true}};
      return this.options.registry.matches('ui.render',{surface:'terminal',...spinner})?spinner
        :{component:'InfoNotice',requestId:randomUUID(),props:{text:event.label,command:null}};
    }
    return undefined;
  }
  private interested(event:AgentEvent,group?:ToolGroupSite):boolean{
    const site=this.site(event);return !!site&&this.options.registry.matches('ui.render',{surface:'terminal',...site})
      ||!!group&&this.options.registry.matches('ui.render',{surface:'terminal',...group});
  }
  push(event:AgentEvent):void{
    if(event.type==='tool_call')this.calls.set(event.call.id,event.call);
    const group=this.groups.observe(event);
    if(event.type==='text'&&this.interested(event)){
      this.text+=event.delta;
      if(this.text.length>256000)this.flushText();
      return;
    }
    this.flushText();this.enqueue(event,group);
  }
  private flushText():void{
    if(!this.text)return;
    const text=this.text;this.text='';this.enqueue({type:'text',delta:text});this.block++;
  }
  private enqueue(event:AgentEvent,group?:ToolGroupSite):void{
    if(!this.queued&&!this.interested(event,group)){
      if(this.options.alive())this.options.write({event});
      if(event.type==='tool_result')this.calls.delete(event.result.callId);
      return;
    }
    this.queued++;
    this.tail=this.tail.then(async()=>{
      if(!this.options.alive())return;
      let drawing:ChatDrawing={event};
      try{drawing=await this.draw(event);}catch{}
      if(group&&this.options.registry.matches('ui.render',{surface:'terminal',...group})){
        try{
          const title=await this.draw({type:'status',label:''},group);
          const text=oneLine(plainText(title.display??(title.event as {label:string}).label)).trim();
          if(text)drawing={...drawing,groupTitle:text.slice(0,240)};
        }catch{}
      }
      if(this.options.alive())this.options.write(drawing);
    }).finally(()=>{this.queued--;if(event.type==='tool_result')this.calls.delete(event.result.callId);});
  }
  async commandOutput(command:string,text:string):Promise<ChatDrawing>{
    const event={type:'status' as const,label:text};
    try{const drawing=await this.draw(event,{component:'CommandOutput',requestId:randomUUID(),props:{command,text}});return this.options.alive()?drawing:{event,display:''};}
    catch{return this.options.alive()?{event}:{event,display:''};}
  }
  async question(text:string,options?:readonly string[]):Promise<string>{
    const event={type:'status' as const,label:text};
    try{
      const drawing=await this.draw(event,{component:'AskUserQuestion',requestId:randomUUID(),
        props:{text,options:options?[...options]:[],isRunning:true}});
      this.options.signal.throwIfAborted();
      if(!this.options.alive())throw Error('Sessione della domanda cambiata');
      return drawing.display===undefined?(drawing.event as typeof event).label:drawing.display||text;
    }catch(error){
      this.options.signal.throwIfAborted();
      if(!this.options.alive())throw error;
      return text;
    }
  }
  async questionPresentation(text:string,options?:readonly string[],requestId=randomUUID()):Promise<{title:string;tree?:ModUiChild}>{
    const event={type:'status' as const,label:text};
    try{
      const drawing=await this.draw(event,{component:'AskUserQuestion',requestId,props:{text,options:options?[...options]:[],isRunning:true}},true);
      this.options.signal.throwIfAborted();
      if(!this.options.alive())throw Error('Sessione della domanda cambiata');
      return {title:drawing.display??(drawing.event.type==='status'?drawing.event.label:text),...(drawing.tree?{tree:drawing.tree}:{})};
    }catch(error){this.options.signal.throwIfAborted();if(!this.options.alive())throw error;return {title:text};}
  }
  async renderSite(site:{component:string;requestId:string;props:Data},onlyPlugin?:string):Promise<ChatDrawing>{
    const event={type:'status' as const,label:typeof site.props.text==='string'?site.props.text:''};
    try{return await this.draw(event,site,false,onlyPlugin);}catch{return {event};}
  }
  private async draw(event:AgentEvent,requested?:{component:string;requestId:string;props:Data},interactive=false,onlyPlugin?:string):Promise<ChatDrawing>{
    const site=requested??this.site(event),o=this.options;
    if(!site||!o.registry.matches('ui.render',{surface:'terminal',...site})||o.signal.aborted)return {event};
    const ref=randomUUID(),input={surface:'terminal',...site,viewport:{columns:o.columns(),rows:process.stdout.rows||24,isFullscreen:false}};
    const pinned=new Map(['tool_use_id','tool_use_ids','tools','kind','origin','isExpanded','isError','command','options','isRunning'].map(key=>[key,JSON.stringify(site.props[key])]));
    let props=site.props;
    const run=()=>o.registry.dispatch('ui.render',input,async final=>{
      if(final.surface!==input.surface||final.component!==input.component||final.requestId!==input.requestId)throw Error('Identità del sito grafico immutabile');
      props=final.props as Data;
      if(props.text!==undefined&&(typeof props.text!=='string'||props.text.length>256000||/[\x00-\x08\x0b-\x1f\x7f]/.test(props.text)))throw Error('Testo grafico non valido');
      for(const [key,value] of pinned)if(JSON.stringify(props[key])!==value)throw Error('Identità della riga immutabile');
      return {type:'engine',ref};
    },{signal:o.signal,...(onlyPlugin?{onlyPlugin}:{})});
    const context=o.context(),tree=await(context?hookToolContext.run(context,run):run()) as ModUiChild;
    if(tree&&typeof tree==='object'&&!Array.isArray(tree)&&(tree as ModUiElement).type==='engine'){
      if((tree as unknown as Data).ref!==ref)throw Error('Riferimento grafico scaduto');
      if(site.component==='Spinner'&&event.type==='status'&&props.text===event.label)
        return this.draw(event,{component:'InfoNotice',requestId:randomUUID(),props:{text:event.label,command:null}});
      if(typeof props.text==='string'){
        if(event.type==='text')return {event:{...event,delta:props.text}};
        if(event.type==='user_message')return {event:{...event,text:props.text}};
        if(event.type==='status')return {event:{...event,label:props.text},props};
      }
      return {event,props};
    }
    let count=0,controls=false;
    const check=(child:ModUiChild,depth=0):void=>{
      if(++count>1000||depth>20)throw Error('Albero chat oltre i limiti');
      if(Array.isArray(child)){for(const item of child)check(item,depth+1);return;}
      if(!child||typeof child!=='object')return;
      const node=child as ModUiElement;
      if(node.type!==Fragment&&!['Box','Text','Code','Markdown',...(interactive?['Button','Input','Select']:[])].includes(String(node.type)))throw Error('Controllo interattivo non supportato nella cronologia');
      if(!node.props||Object.values(node.props).some(value=>typeof value==='function'))throw Error('Callback non supportata nella cronologia');
      if(['Button','Input','Select'].includes(String(node.type)))controls=true;
      check(node.props.children as ModUiChild,depth+1);
    };
    check(tree);
    if(controls){renderModPaneBody(tree,Math.max(1,o.columns()-2),o.theme(),undefined,undefined,Math.max(1,(process.stdout.rows||24)-6));return {event,tree};}
    const display=renderModPaneBody(tree,Math.max(1,o.columns()-2),o.theme()).lines.join('\n');
    if(site.component==='Spinner'&&event.type==='status'){
      const label=oneLine(plainText(display)).slice(0,240).trim();
      return {event:label?{...event,label}:event};
    }
    return {event,display};
  }
  async finish():Promise<void>{this.flushText();await this.tail;}
}
