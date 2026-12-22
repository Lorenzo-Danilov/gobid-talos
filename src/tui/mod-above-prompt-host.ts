import type {ExtensionPane} from '../extensions/types.js';
import type {TuiTheme} from './branding.js';
import type {ScreenKey,ScreenPointer} from './terminal-screen.js';
import type {TerminalImage} from './terminal-graphics.js';
import {ModPaneScreen} from './mod-pane-screen.js';
import {fitLine} from './terminal-text.js';

export interface AbovePromptArrangement{readonly isCollapsed:boolean;readonly isFocused:boolean;readonly isWorking:boolean;readonly maxRows:number;readonly bodyColumns:number;readonly view:{agentId?:string}}
type Entry={pane:ExtensionPane;screen:ModPaneScreen};
const pluginOf=(id:string):string=>id.endsWith(':AbovePrompt')?id.slice(0,-':AbovePrompt'.length):id;

export class ModAbovePromptHost{
 private readonly entries=new Map<string,Entry>();
 private collapsed=false;private shown=false;private disposed=false;private focusOwner='';private wasFocused=false;
 private ranges:readonly {id:string;start:number;end:number}[]=[];
 private images:readonly TerminalImage[]=[];
 constructor(private readonly theme:()=>TuiTheme,private readonly refresh:()=>void,
  private readonly arrange?:(plugins:readonly string[],state:AbovePromptArrangement)=>readonly string[]|undefined){}
 set(pane:ExtensionPane):void{
  if(this.disposed||pane.signal.aborted){pane.close();return;}
  const previous=this.entries.get(pane.id);this.entries.delete(pane.id);previous?.screen.dispose();
  const screen=new ModPaneScreen(pane,this.theme,this.refresh,undefined,()=>{
   if(this.entries.get(pane.id)?.pane===pane){this.entries.delete(pane.id);this.refresh();}
  },true);
  this.entries.set(pane.id,{pane,screen});this.refresh();
 }
 private live():Entry[]{return [...this.entries.values()].filter(entry=>!entry.pane.signal.aborted);}
 private ordered(state:AbovePromptArrangement):Entry[]{
  const live=this.live(),plugins=live.map(entry=>pluginOf(entry.pane.id));
  let order:readonly string[]|undefined;try{order=this.arrange?.(plugins,state);}catch{order=undefined;}
  if(!order)return live;
  const byPlugin=new Map(live.map(entry=>[pluginOf(entry.pane.id),entry]));
  return [...new Set(order)].flatMap(plugin=>byPlugin.has(plugin)?[byPlugin.get(plugin)!]:[]);
 }
 private owner():Entry|undefined{const entry=this.entries.get(this.focusOwner);return entry&&!entry.pane.signal.aborted?entry:undefined;}
 get capturesPointer():boolean{return !this.collapsed&&this.live().some(entry=>entry.screen.capturesPointer);}
 graphics():readonly TerminalImage[]{return this.collapsed||!this.shown?[]:this.images;}
 get visible():boolean{return this.shown&&this.live().length>0;}
 frame(columns:number,rows:number,focused:boolean,isWorking:boolean,view:{agentId?:string}={}):readonly string[]{
  const entries=rows>0?this.ordered({isCollapsed:this.collapsed,isFocused:focused,isWorking,maxRows:rows,bodyColumns:columns,view}):[];
  if(!entries.length){this.shown=false;this.wasFocused=false;this.ranges=[];this.images=[];return[];}
  if(focused&&!this.wasFocused)this.focusOwner=entries[0]!.pane.id;this.wasFocused=focused;
  const lines:string[]=[],ranges:{id:string;start:number;end:number}[]=[],images:TerminalImage[]=[];
  for(const entry of entries){
   const budget=rows-lines.length;if(budget<=0)break;
   entry.screen.setRenderState({isFocused:focused&&this.focusOwner===entry.pane.id,isWorking,view});
   const drawn=entry.screen.render(columns,budget).slice(0,budget);
   if(!drawn.length)continue;
   ranges.push({id:entry.pane.id,start:lines.length,end:lines.length+drawn.length});
   images.push(...entry.screen.graphics().map(frame=>({...frame,y:frame.y+lines.length})));
   lines.push(...drawn);
  }
  this.ranges=ranges;this.images=images;this.shown=lines.length>0;
  return this.collapsed&&this.shown?[this.theme().muted(fitLine(' [+] Mod · Ctrl+X Ctrl+A',columns-1))]:lines;
 }
 toggle():void{if(this.visible){this.collapsed=!this.collapsed;this.refresh();}}
 key(text:string,key:ScreenKey):'close'|void{
  const entry=this.owner();if(key.name==='escape')entry?.screen.releaseClientFocus();
  if(!entry||!this.shown||this.collapsed||key.name==='escape'||key.ctrl&&key.name==='c')return'close';
  entry.screen.key(text,key);
 }
 paste(text:string):void{const entry=this.owner();if(entry&&!this.collapsed)entry.screen.paste(text);}
 scroll(delta:number):void{if(!this.collapsed)(this.owner()??this.live()[0])?.screen.scroll(delta);}
 private at(y:number):{entry:Entry;y:number}|undefined{
  const range=this.ranges.find(range=>y-1>=range.start&&y-1<range.end);const entry=range&&this.entries.get(range.id);
  return entry&&!entry.pane.signal.aborted?{entry,y:y-range!.start}:undefined;
 }
 pointer(x:number,y:number,press:boolean):boolean{
  if(this.collapsed){if(press)this.toggle();return press;}
  const hit=this.at(y);if(!hit)return false;
  if(press)this.focusOwner=hit.entry.pane.id;return hit.entry.screen.pointer(x,hit.y,press);
 }
 pointerEvent(x:number,y:number,event:ScreenPointer):boolean{
  if(this.collapsed){if(event.type==='down')this.toggle();return event.type==='down';}
  const captured=this.live().find(entry=>entry.screen.capturesPointer);
  if(captured){const range=this.ranges.find(range=>range.id===captured.pane.id);return captured.screen.pointerEvent(x,y-(range?.start??0),event);}
  const hit=this.at(y);if(!hit)return false;
  if(event.type==='down')this.focusOwner=hit.entry.pane.id;
  return hit.entry.screen.pointerEvent(x,hit.y,event);
 }
 dispose():void{if(this.disposed)return;this.disposed=true;const entries=[...this.entries.values()];this.entries.clear();for(const entry of entries)entry.screen.dispose();this.shown=false;}
}
