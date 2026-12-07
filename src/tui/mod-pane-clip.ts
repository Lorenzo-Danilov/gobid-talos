import type {ModPaneControl} from './mod-pane-render.js';
interface Rectangle {readonly x:number;readonly y:number;readonly width:number;readonly height:number}

export function clipPaneControls(controls:readonly ModPaneControl[],bounds:Rectangle):ModPaneControl[]{
 return controls.flatMap(control=>{
  const x=Math.max(control.x,bounds.x),y=Math.max(control.y,bounds.y);
  const right=Math.min(control.x+control.width,bounds.x+bounds.width),bottom=Math.min(control.y+control.height,bounds.y+bounds.height);
  if(right<=x||bottom<=y)return [];
  if(control.kind==='Image'&&(x!==control.x||y!==control.y))return [];
  if(x===control.x&&y===control.y&&right===control.x+control.width&&bottom===control.y+control.height)return [control];
  return [{...control,x,y,width:right-x,height:bottom-y,
   ...(x!==control.x?{clipOffsetX:(control.clipOffsetX??0)+x-control.x}:{}),
   ...(y!==control.y?{clipOffsetY:(control.clipOffsetY??0)+y-control.y}:{})}];
 });
}
