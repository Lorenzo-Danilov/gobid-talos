import {terminalWidth,plainText} from './terminal-text.js';
import type {ModUiChild,ModUiElement} from '../plugins/mod-ui-tree.js';
import type {ModPaneBody} from './mod-pane-render.js';
type Props=Readonly<Record<string,unknown>>;
const propsOf=(child:ModUiChild):Props=>child&&typeof child==='object'&&!Array.isArray(child)?(child as ModUiElement).props:{};
const weight=(value:unknown,fallback:number)=>{if(value===undefined)return fallback;if(typeof value!=='number'||!Number.isFinite(value)||value<0||value>10000)throw new Error('Peso flex mod non valido');return value;};
export function flexDimension(value:unknown,total:number,fallback:number):number{
 if(value===undefined)return fallback;
 const n=typeof value==='string'&&/^\d+%$/.test(value)?Math.floor(total*Number(value.slice(0,-1))/100):value;
 if(!Number.isInteger(n)||Number(n)<0||Number(n)>2000)throw new Error('Dimensione flex mod non valida');return Number(n);
}
export function intrinsicWidth(child:ModUiChild,depth=0):number{
 if(depth>20)throw new Error('Albero flex oltre i limiti');
 if(child==null||typeof child==='boolean')return 1;if(typeof child==='string'||typeof child==='number')return Math.max(1,...String(child).split('\n').map(terminalWidth));
 if(Array.isArray(child))return Math.max(1,...child.map(value=>intrinsicWidth(value,depth+1)));
 const node=child as ModUiElement,p=node.props;
 if(typeof p.width==='number')return flexDimension(p.width,2000,1);
 if(typeof p.columns==='number')return flexDimension(p.columns,2000,1);
 const children=Array.isArray(p.children)?p.children:[p.children];
 if(node.type==='Box')return p.flexDirection==='row'||p.flexDirection==='row-reverse'?children.reduce((sum,value)=>sum+intrinsicWidth(value,depth+1),0):Math.max(1,...children.map(value=>intrinsicWidth(value,depth+1)));
 const value=p.label??p.text??p.source??p.children??'';
 return Math.max(1,terminalWidth(plainText(typeof value==='string'?value:''))+(node.type==='Button'?4:0));
}
export function flexSizes(bases:readonly number[],props:readonly Props[],total:number,axis:'width'|'height'):number[]{
 const minKey=axis==='width'?'minWidth':'minHeight',maxKey=axis==='width'?'maxWidth':'maxHeight';
 const mins=props.map(p=>flexDimension(p[minKey],total,axis==='width'?1:0)),maxs=props.map((p,i)=>Math.max(mins[i]!,flexDimension(p[maxKey],total,2000)));
 const sizes=bases.map((base,i)=>Math.max(mins[i]!,Math.min(maxs[i]!,base)));
 const growing=sizes.reduce((a,b)=>a+b,0)<total,weights=props.map((p,i)=>growing?weight(p.flexGrow,0):weight(p.flexShrink,1)*bases[i]!);
 let remainder=Math.abs(total-sizes.reduce((a,b)=>a+b,0));
 for(let round=0;remainder>0&&round<=sizes.length;round++){
  const active=sizes.map((size,i)=>i).filter(i=>weights[i]!>0&&(growing?sizes[i]!<maxs[i]!:sizes[i]!>mins[i]!));
  const sum=active.reduce((n,i)=>n+weights[i]!,0);if(!sum)break;
  const shares=active.map(i=>({i,raw:remainder*weights[i]!/sum}));let used=0;
  for(const {i,raw} of shares){const n=Math.min(Math.floor(raw),growing?maxs[i]!-sizes[i]!:sizes[i]!-mins[i]!);sizes[i]!+=growing?n:-n;used+=n;}
  remainder-=used;
  for(const {i}of shares.sort((a,b)=>(b.raw%1)-(a.raw%1)))if(remainder&&(growing?sizes[i]!<maxs[i]!:sizes[i]!>mins[i]!)){sizes[i]!+=growing?1:-1;remainder--;}
 }
 return sizes;
}
export function rowGroups(children:readonly ModUiChild[],width:number,gap:number,wrap:unknown):readonly (readonly number[])[]{
 if(wrap!==undefined&&!['nowrap','wrap','wrap-reverse'].includes(String(wrap)))throw new Error('flexWrap mod non valido');
 const groups:number[][]=[[]];let used=0;
 children.forEach((child,index)=>{const p=propsOf(child),size=flexDimension(p.width,width,intrinsicWidth(child));
  if(wrap&&wrap!=='nowrap'&&groups.at(-1)!.length&&used+gap+size>width){groups.push([]);used=0;}
  used+=(used?gap:0)+size;groups.at(-1)!.push(index);
 });return wrap==='wrap-reverse'?groups.reverse():groups;
}
export function rowWidths(children:readonly ModUiChild[],width:number,gap:number,wrapped:boolean):number[]{
 const props=children.map(propsOf),free=Math.max(0,width-gap*Math.max(0,children.length-1));
 const custom=wrapped||props.some(p=>p.flexGrow!==undefined||p.flexShrink!==undefined);
 const fixed=props.reduce((sum,p)=>sum+(p.width===undefined?0:flexDimension(p.width,width,0)),0),auto=props.filter(p=>p.width===undefined).length;
 const bases=children.map((child,i)=>flexDimension(props[i]!.width,width,custom?intrinsicWidth(child):Math.max(1,Math.floor((free-fixed)/Math.max(1,auto)))));
 return flexSizes(bases,props,free,'width');
}
export function columnSizes(parts:readonly ModPaneBody[],children:readonly ModUiChild[],height:number,gap:number):number[]{
 if(!height)return parts.map(part=>part.lines.length);
 return flexSizes(parts.map(part=>part.lines.length),children.map(propsOf),Math.max(0,height-gap*Math.max(0,parts.length-1)),'height');
}
