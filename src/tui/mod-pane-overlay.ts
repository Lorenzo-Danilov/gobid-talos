import {clipPaneControls} from "./mod-pane-clip.js";
import {padLine,terminalWidth} from './terminal-text.js';
import type {ModPaneBody} from './mod-pane-render.js';
import type {ModUiChild,ModUiElement} from '../plugins/mod-ui-tree.js';
import {flexDimension} from './mod-pane-flex.js';
const segments=new Intl.Segmenter(undefined,{granularity:'grapheme'});
function cells(text:string,start:number,width:number):string{
 if(width<=0)return '';let cursor=0,styles='',out='';
 for(const part of text.split(/(\x1b\[[0-9;]*m|\x1b\][\s\S]*?(?:\x07|\x1b\\))/g)){
  if(part.startsWith('\x1b[')){styles=part==='\x1b[0m'?'':styles+part;if(cursor>=start&&cursor<start+width)out+=part;continue;}
  if(part.startsWith('\x1b'))continue;
  for(const {segment}of segments.segment(part)){
   const size=terminalWidth(segment);if(cursor>=start+width)return out+'\x1b[0m';
   if(cursor+size>start){if(!out)out=styles;out+=cursor>=start&&cursor+size<=start+width?segment:' '.repeat(Math.max(0,Math.min(cursor+size,start+width)-Math.max(cursor,start)));}
   cursor+=size;
  }
 }
 return out+'\x1b[0m';
}
const offset=(value:unknown,fallback=0):number=>{if(value===undefined)return fallback;if(!Number.isInteger(value)||Math.abs(Number(value))>2000)throw new Error('Offset assoluto mod non valido');return Number(value);};
export function absoluteOverlay(base:ModPaneBody,children:readonly ModUiChild[],width:number,height:number,render:(child:ModUiChild,index:number,columns:number)=>ModPaneBody):ModPaneBody{
 let lines=[...base.lines],controls=[...base.controls];
 for(const [index,child]of children.entries()){
  const node=child as ModUiElement,p=node.props;
  const left=offset(p.left),top=offset(p.top),right=offset(p.right),bottom=offset(p.bottom);
  const columns=flexDimension(p.width,width,p.left!==undefined&&p.right!==undefined?Math.max(0,width-left-right):width);
  const rows=p.height===undefined?(p.top!==undefined&&p.bottom!==undefined?Math.max(0,height-top-bottom):undefined):flexDimension(p.height,height,0);
  const body=render({...node,props:{...p,position:'relative',width:Math.max(1,columns),...(rows!==undefined?{height:rows}:{})}},index,Math.max(1,columns));
  const x=p.left!==undefined?left:p.right!==undefined?width-right-columns:0,y=p.top!==undefined?top:p.bottom!==undefined?height-bottom-body.lines.length:0;
  const x0=Math.max(0,x),x1=Math.min(width,x+columns),y0=Math.max(0,y),y1=Math.min(height,y+body.lines.length);
  if(x1<=x0||y1<=y0)continue;
  while(lines.length<height)lines.push('');
  for(let row=y0;row<y1;row++){
   const previous=padLine(lines[row]??'',width),layer=padLine(body.lines[row-y]??'',columns);
   lines[row]=padLine(cells(previous,0,x0),x0)+padLine(cells(layer,x0-x,x1-x0),x1-x0)+cells(previous,x1,width-x1);
  }
  controls=controls.filter(control=>control.x+control.width<=x0||control.x>=x1||control.y+control.height<=y0||control.y>=y1);
  controls.push(...clipPaneControls(body.controls.map(control=>({...control,x:control.x+x,y:control.y+y})),{x:x0,y:y0,width:x1-x0,height:y1-y0}));
 }
 return {lines,controls};
}
