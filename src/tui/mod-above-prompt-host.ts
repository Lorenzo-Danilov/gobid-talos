import type {ExtensionPane} from '../extensions/types.js';
import type {TuiTheme} from './branding.js';
import type {ScreenKey,ScreenPointer} from './terminal-screen.js';
import {ModPaneScreen} from './mod-pane-screen.js';
import {fitLine} from './terminal-text.js';
export class ModAbovePromptHost{
 private readonly entries=new Map<string,{pane:ExtensionPane;screen:ModPaneScreen}>();
 private collapsed=false;private shown=false;private disposed=false;private focusOwner='';private wasFocused=false;
 constructor(private readonly theme:()=>TuiTheme,private readonly refresh:()=>void){}
 set(pane:ExtensionPane):void{
  if(this.disposed||pane.signal.aborted){pane.close();return;}
  const previous=this.entries.get(pane.id);this.entries.delete(pane.id);previous?.screen.dispose();
  const screen=new ModPaneScreen(pane,this.theme,this.refresh,undefined,()=>{
   if(this.entries.get(pane.id)?.pane===pane){this.entries.delete(pane.id);this.refresh();}
  },true);
  this.entries.set(pane.id,{pane,screen});this.refresh();
 }
 private current(){return [...this.entries.values()].find(entry=>!entry.pane.signal.aborted);}
 get capturesPointer():boolean{return !this.collapsed&&!!this.current()?.screen.capturesPointer;}
 graphics(){return this.collapsed||!this.shown?[]:this.current()?.screen.graphics()??[];}
 get visible():boolean{return this.shown&&!!this.current();}
 frame(columns:number,rows:number,focused:boolean,isWorking:boolean,view:{agentId?:string}={}):readonly string[]{
  const entry=this.current();if(!entry||rows<=0){this.shown=false;this.wasFocused=false;return[];}
  if(focused&&!this.wasFocused)this.focusOwner=entry.pane.id;this.wasFocused=focused;
  entry.screen.setRenderState({isFocused:focused&&this.focusOwner===entry.pane.id,isWorking,view});
  const lines=entry.screen.render(columns,Math.max(1,rows));this.shown=lines.length>0;
  return this.collapsed&&this.shown?[this.theme().muted(fitLine(' [+] Mod · Ctrl+X Ctrl+A',columns-1))]:lines;
 }
 toggle():void{if(this.visible){this.collapsed=!this.collapsed;this.refresh();}}
 key(text:string,key:ScreenKey):'close'|void{
  const entry=this.current();if(key.name==='escape')entry?.screen.releaseClientFocus();if(!entry||!this.shown||this.collapsed||this.focusOwner!==entry.pane.id||key.name==='escape'||key.ctrl&&key.name==='c')return'close';
  entry.screen.key(text,key);
 }
 paste(text:string):void{const entry=this.current();if(entry&&this.focusOwner===entry.pane.id&&!this.collapsed)entry.screen.paste(text);}
 scroll(delta:number):void{if(!this.collapsed)this.current()?.screen.scroll(delta);}
 pointer(x:number,y:number,press:boolean):boolean{
  const entry=this.current();if(!entry)return false;
  if(this.collapsed){if(press)this.toggle();return press;}
  if(press)this.focusOwner=entry.pane.id;return entry.screen.pointer(x,y,press);
 }
 pointerEvent(x:number,y:number,event:ScreenPointer):boolean{
  const entry=this.current();if(!entry)return false;
  if(this.collapsed){if(event.type==='down')this.toggle();return event.type==='down';}
  if(event.type==='down')this.focusOwner=entry.pane.id;
  return entry.screen.pointerEvent(x,y,event);
 }
 dispose():void{if(this.disposed)return;this.disposed=true;const entries=[...this.entries.values()];this.entries.clear();for(const entry of entries)entry.screen.dispose();this.shown=false;}
}
