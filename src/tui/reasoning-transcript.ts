import type {Message} from '../core/types.js';
import type {TuiTheme} from './branding.js';
import {tr} from './i18n.js';
import {fitLine,oneLine,plainText,wrapText} from './terminal-text.js';

export function reasoningTitle(text:string,columns:number,running=false):string {
  const preview=oneLine(plainText(text)).trim().slice(0,120);
  return fitLine(' > '+tr('Ragionamento','Thinking')+(running?' · '+tr('in corso','streaming'):'')+(preview?' · '+preview:''),Math.max(1,columns-1));
}
export function reasoningRows(text:string,theme:TuiTheme,columns:number):string[]{
  return wrapText(plainText(text),Math.max(1,columns-6)).map(line=>'   '+theme.dim(line));
}
export function visibleReasoning(message:Message):string {
  if(message.role!=='assistant')return '';
  const native=message.nativeContent;if(!native||!Array.isArray(native.blocks))return '';
  if(native.format==='anthropic')return native.blocks.filter(block=>block.type==='thinking'&&typeof block.thinking==='string').map(block=>block.thinking).join('\n\n');
  if(native.format==='gemini')return native.blocks.filter(block=>block.thought===true&&typeof block.text==='string').map(block=>block.text).join('');
  if(native.format==='responses')return native.blocks.filter(block=>block.type==='reasoning').flatMap(block=>
    (Array.isArray(block.summary)?block.summary:[]).flatMap((part:unknown)=>{
      const item=part as Record<string,unknown>|null;
      return item&&item.type==='summary_text'&&typeof item.text==='string'?[item.text]:[];
    })).join('\n\n');
  return '';
}
interface Control {
  write(text:string):void;logLength():number;setLogLine?(index:number,text:string):void;
  fold?(start:number,end:number,summary:string):number;
  openFold?(start:number,summary:string):number;updateFold?(id:number,end:number,summary:string):void;
  closeFold?(id:number,summary?:string):void;updateFoldSummary?(id:number,summary:string):void;
  batchTranscript?(update:()=>void):void;
}
export class ReasoningTranscript {
  private text='';private start=-1;private rows=0;private fold:number|undefined;
  private paintedCharacters=0;
  private timer:ReturnType<typeof setTimeout>|undefined;private paintedAt=0;private dirty=false;
  constructor(private readonly control:Control,private readonly theme:TuiTheme,private readonly columns:()=>number,private readonly deferred=false){}
  append(delta:string):void {
    for(let offset=0;offset<delta.length;){
      const next=Math.min(delta.length-offset,64000-this.text.length);
      this.text+=delta.slice(offset,offset+next);offset+=next;this.dirty=true;
      if(this.text.length===64000)this.finish();
    }
    if(this.deferred)return;
    if(Date.now()-this.paintedAt>=100)this.flush();
    else if(!this.timer){this.timer=setTimeout(()=>{this.timer=undefined;this.flush();},100);this.timer.unref();}
  }
  flush():void {
    if(!this.dirty||!this.text.trim())return;
    const c=this.control;
    if(this.start>=0&&c.logLength()!==this.start+this.rows){
      const remainder=this.text.slice(this.paintedCharacters);
      this.freeze();this.text=remainder;this.start=-1;this.rows=0;this.fold=undefined;this.paintedCharacters=0;
      if(!this.text.trim()){this.dirty=false;return;}
    }
    this.dirty=false;this.paintedAt=Date.now();
    const update=()=>{
      const title=this.theme.dim(reasoningTitle(this.text,this.columns(),true));
      if(this.start<0){c.write('\n');this.start=c.logLength();}
      const all=reasoningRows(this.text,this.theme,this.columns()),folded=!!c.fold||!!c.openFold;
      const rows=folded?all:[title,...all.slice(0,2)];
      for(let index=0;index<Math.min(this.rows,rows.length);index++)c.setLogLine?.(this.start+index,rows[index]!);
      for(let index=rows.length;index<this.rows;index++)c.setLogLine?.(this.start+index,'');
      if(rows.length>this.rows)c.write(rows.slice(this.rows).join('\n')+'\n');
      this.rows=Math.max(this.rows,rows.length);this.paintedCharacters=this.text.length;
      if(folded){
        if(this.fold===undefined)this.fold=c.fold?.(this.start,this.start+this.rows,title)??c.openFold?.(this.start,title);
        if(this.fold!==undefined){if(c.updateFold)c.updateFold(this.fold,this.start+this.rows,title);else c.closeFold?.(this.fold,title);}
      }
    };
    if(c.batchTranscript)c.batchTranscript(update);else update();
  }
  private freeze():void {
    const c=this.control,title=this.theme.dim(reasoningTitle(this.text.slice(0,this.paintedCharacters),this.columns()));
    if(this.fold!==undefined){
      if(c.updateFold)c.updateFold(this.fold,this.start+this.rows,title);
      else if(c.logLength()===this.start+this.rows)c.closeFold?.(this.fold,title);
      else c.updateFoldSummary?.(this.fold,title);
    }else if(this.start>=0)c.setLogLine?.(this.start,title);
  }
  finish():void {
    if(this.timer){clearTimeout(this.timer);this.timer=undefined;}
    this.flush();
    this.freeze();
    this.text='';this.start=-1;this.rows=0;this.fold=undefined;this.paintedCharacters=0;this.dirty=false;
  }
}
