import {clipPaneControls} from "./mod-pane-clip.js";
import {columnWrap} from "./mod-pane-column-wrap.js";
import {absoluteOverlay} from "./mod-pane-overlay.js";
import {renderRaster,renderModImage} from "./mod-pane-raster.js";
import {renderModProgress} from "./mod-pane-progress.js";
import {paintBackground} from "./mod-pane-background.js";
import {rowGroups,rowWidths,columnSizes,flexDimension} from "./mod-pane-flex.js";
import { Fragment, ClientRegion, type ModUiChild, type ModUiElement } from "../plugins/mod-ui-tree.js";
import type { TuiTheme } from "./branding.js";
import { fitLine, padLine, plainText, wrapText, terminalWidth } from "./terminal-text.js";

export interface ModPaneControl {
  readonly key: string; readonly kind: "Button" | "Input" | "Select" | "Link" | "ClientRegion" | "Image";
  readonly x: number; readonly y: number; readonly width: number; readonly height: number;
  readonly clipOffsetX?: number; readonly clipOffsetY?: number;
  readonly props: Readonly<Record<string, unknown>>;
}
export interface ModPaneBody { readonly lines: readonly string[]; readonly controls: readonly ModPaneControl[] }
const amount = (value: unknown, fallback = 0): number => { if (value === undefined) return fallback; if (!Number.isInteger(value) || Number(value) < 0 || Number(value) > 32) throw new Error("Spaziatura UI mod non valida"); return Number(value); };
const heightValue=(value:unknown,fallback:number):number=>{if(value===undefined)return fallback;if(!Number.isInteger(value)||Number(value)<0||Number(value)>2000)throw new Error('Altezza UI mod non valida');return Number(value);};
const alignOffset=(free:number,index:number,count:number,justify:unknown):number=>{
 if(justify==='center')return Math.floor(free/2);if(justify==='flex-end')return free;
 if(justify==='space-between')return count>1?Math.floor(free*index/(count-1)):0;
 if(justify==='space-around')return Math.floor(free*(2*index+1)/(2*count));
 if(justify==='space-evenly')return Math.floor(free*(index+1)/(count+1));return 0;
};
export function renderModPaneBody(root: ModUiChild, columns: number, theme: TuiTheme, focused?: string, hovered?: string, viewportHeight?: number): ModPaneBody {
  let graphicCells=0,graphicBytes=0;
  let visited = 0; const keys = new Set<string>();
  const paint = (text: string, props: Readonly<Record<string, unknown>>) => {
    let value = props.bold || Number(props.weight) >= 600 ? theme.bold(text) : text;
    if (props.dimColor) value = theme.dim(value);
    const color = props.color;
    const rgb = typeof color === "string" && /^#[0-9a-f]{6}$/i.test(color) ? [1, 3, 5].map(index => Number.parseInt(color.slice(index, index + 2), 16)) : undefined;
    if (rgb) value = `\x1b[38;2;${rgb.join(";")}m${value}\x1b[0m`;
    const named: Record<string, string> = { black: "30", blue: "34", magenta: "35", cyan: "36", white: "37", gray: "90", grey: "90" };
    if (typeof color === "string" && Object.hasOwn(named, color)) value = `\x1b[${named[color]}m${value}\x1b[0m`;
    if (props.underline) value = "\x1b[4m" + value + "\x1b[0m";
    if (props.italic) value = "\x1b[3m" + value + "\x1b[0m";
    if (props.strikethrough) value = "\x1b[9m" + value + "\x1b[0m";
    if (color === "red") value = theme.red(value); else if (color === "green") value = theme.green(value);
    else if (["yellow", "lime", "accent"].includes(String(color))) value = theme.yellow(value);
    return value;
  };
  const textOf = (child: ModUiChild, depth = 0): string => {
    if (depth > 20) throw new Error("Testo UI mod troppo profondo");
    if (child == null || typeof child === "boolean") return "";
    if (Array.isArray(child)) return child.map(value => textOf(value, depth + 1)).join("");
    if (typeof child === "string" || typeof child === "number") return plainText(String(child));
    const node = child as ModUiElement;
    if (node.type !== "Text" && node.type !== Fragment) throw new Error("Elemento non testuale in un’etichetta mod");
    return textOf(node.props.children as ModUiChild, depth + 1);
  };
  const size = (value: unknown, width: number) => {
    if (value === undefined) return width;
    const number = typeof value === "string" && /^\d+%$/.test(value) ? Math.floor(width * Number(value.slice(0, -1)) / 100) : value;
    if (!Number.isInteger(number) || Number(number) < 1) throw new Error("Larghezza UI mod non valida");
    return Math.max(1, Math.min(width, Number(number)));
  };
  const renderNode = (child: ModUiChild, maxWidth: number, path: string, depth: number): ModPaneBody => {
    if (++visited > 1000 || depth > 20) throw new Error("Albero UI mod oltre i limiti");
    if (child == null || typeof child === "boolean") return { lines: [], controls: [] };
    if (typeof child === "string" || typeof child === "number") child = { type: "Text", props: { children: child } };
    if (Array.isArray(child)) child = { type: "Box", props: { children: child } };
    const node = child as ModUiElement, props = node.props;
    if (!props || typeof props !== "object") throw new Error("Nodo UI mod non valido");
    if(props.display==='none')return {lines:[],controls:[]};
    if(node.type===ClientRegion){
      const result=renderNode({type:'Box',props},maxWidth,path,depth+1);
      const key=String(props.key);if(keys.has(key))throw new Error('Chiave Client duplicata');keys.add(key);
      const columns=size(props.width,maxWidth),rows=Math.min(result.lines.length,heightValue(props.height,result.lines.length));
      if(typeof props.onClientLayout==='function')props.onClientLayout(columns,rows);
      return {...result,controls:[...result.controls,{key,kind:'ClientRegion',x:0,y:0,width:columns,height:rows,props}]};
    }
    const minimum=props.minWidth===undefined?1:size(props.minWidth,maxWidth);
    const maximum=props.maxWidth===undefined?maxWidth:size(props.maxWidth,maxWidth);
    const width = Math.min(maxWidth,Math.max(minimum,Math.min(maximum,size(props.width, maxWidth))));
    if(node.type==='Raster'||node.type==='Image'){
      graphicCells+=Number(props.columns)*Number(props.rows);
      const source=props.source as Record<string,unknown>|undefined,data=node.type==='Raster'?props.cells:source?.rgba??source?.png;graphicBytes+=typeof data==='string'?Math.ceil(data.length*3/4):0;
      if(!Number.isSafeInteger(graphicCells)||graphicCells>262144||graphicBytes>8*1024*1024)throw new Error('Budget grafico mod superato');
      if(props.key!==undefined){const key=String(node.type)+':'+String(props.key);if(keys.has(key))throw new Error('Chiave grafica mod duplicata');keys.add(key);}
      const lines=node.type==='Raster'?renderRaster(props,width):renderModImage(props,width);
      return {lines,controls:node.type==='Image'?[{key:'@image:'+path,kind:'Image',x:0,y:0,width:Math.min(width,Number(props.columns)),height:lines.length,props}]:[]};
    }
    if (node.type === "Progress") {
      const tone = { color: props.color };
      return { lines: [renderModProgress(props, width, { fill: text => paint(text, tone), rest: text => theme.dim(text), label: text => paint(text, tone) })], controls: [] };
    }
    if (node.type !== "Box" && node.type !== Fragment) {
      const control = ["Button", "Input", "Select", "Link"].includes(String(node.type));
      let text: string;
      if (node.type === "Code") text = plainText(String(props.source ?? ""));
      else if (node.type === "Markdown") text = plainText(String(props.text ?? ""));
      else text = props.label !== undefined ? plainText(String(props.label)) : textOf(props.children as ModUiChild);
      if (text.length > 64000) throw new Error("Testo UI mod oltre 64k caratteri");
      if (!control) {
        if(props.textAlign!==undefined&&!['left','center','right'].includes(String(props.textAlign)))throw new Error('Allineamento testo mod non valido');
        return {lines:(props.wrap===false?[fitLine(text,width)]:wrapText(text,width,true,1000)).map(line=>{
          const clipped=fitLine(line,width),space=Math.max(0,width-terminalWidth(clipped));
          return paint(' '.repeat(props.textAlign==='right'?space:props.textAlign==='center'?Math.floor(space/2):0)+clipped,props);
        }),controls:[]};
      }
      if (["Input", "Select"].includes(String(node.type)) && props.key === undefined) throw new Error("Input e Select mod richiedono una key");
      const key = props.key === undefined ? node.type === "Button" && text ? text : path : String(props.key);
      if (!key || keys.has(key)) throw new Error("Chiave controllo UI mod vuota o duplicata"); keys.add(key);
      if (node.type === "Input") text += (text ? ": " : "") + plainText(String(props.value ?? props.placeholder ?? ""));
      else if (node.type === "Select") {
        const options = props.options;
        if (!Array.isArray(options) || !options.length || options.length > 100 || new Set(options.map(option => option?.value ?? option)).size !== options.length) throw new Error("Opzioni Select mod non valide");
        const selected = options.find(option => option && (option.value ?? option) === props.value);
        text += (text ? ": " : "") + plainText(String(selected?.label ?? props.value ?? ""));
      } else if (node.type === "Button") text = props.plain ? (props.hotkey ? String(props.hotkey) + ": " : "") + text : "[ " + text + " ]";
      const label = padLine(fitLine(text, width), width), active = key === focused || key === hovered;
      return { lines: [active ? theme.selected(label) : paint(label, props)], controls: [{ key, kind: node.type as ModPaneControl["kind"], x: 0, y: 0, width, height: 1, props }] };
    }
    if (props.display === "none") return { lines: [], controls: [] };
    if (props.position!==undefined&&!["relative","absolute"].includes(String(props.position)))throw new Error("Posizione UI mod non valida");
    const allChildren = (Array.isArray(props.children) ? props.children : [props.children]).filter(value => value != null && value !== false) as ModUiChild[];
    const absolute=allChildren.filter(value=>value&&typeof value==='object'&&!Array.isArray(value)&&(value as ModUiElement).props.position==='absolute');
    const children=allChildren.filter(value=>!absolute.includes(value));
    const gap = amount(["row","row-reverse"].includes(String(props.flexDirection)) ? props.columnGap : props.rowGap, amount(props.gap)), border = props.borderStyle !== undefined && props.borderStyle !== "none";
    if (border && !["single", "round", "double"].includes(String(props.borderStyle))) throw new Error("Bordo UI mod non supportato");
    if(props.flexDirection!==undefined&&!['row','column','row-reverse','column-reverse'].includes(String(props.flexDirection)))throw new Error('flexDirection mod non valido');
    const horizontal = props.flexDirection === "row"||props.flexDirection==='row-reverse';
    const left = amount(props.paddingLeft, amount(props.paddingX, amount(props.padding))), right = amount(props.paddingRight, amount(props.paddingX, amount(props.padding)));
    const top = amount(props.paddingTop, amount(props.paddingY, amount(props.padding))), bottom = amount(props.paddingBottom, amount(props.paddingY, amount(props.padding)));
    const inner = Math.max(1, width - left - right - (border ? 2 : 0));
    if(props.justifyContent!==undefined&&!['flex-start','center','flex-end','space-between','space-around','space-evenly'].includes(String(props.justifyContent)))throw new Error('justifyContent mod non supportato');
    const targetHeight=props.height===undefined&&props.minHeight===undefined?0:Math.max(0,Math.min(heightValue(props.maxHeight,2000),Math.max(heightValue(props.minHeight,0),heightValue(props.height,0)))-top-bottom-(border?2:0));
    const childHeight=props.height===undefined?undefined:targetHeight;
    let lines: string[] = [], controls: ModPaneControl[] = [];
    if (!horizontal && props.flexWrap && props.flexWrap !== 'nowrap' && children.length) {
      if(!['wrap','wrap-reverse'].includes(String(props.flexWrap)))throw new Error('flexWrap mod non valido');
      const result=columnWrap(children,inner,targetHeight,gap,amount(props.columnGap,amount(props.gap)),props.flexDirection==='column-reverse',props.flexWrap==='wrap-reverse',
        (value,index,columns)=>render(value,columns,path+'.'+index,depth+1,childHeight));
      lines=[...result.lines];controls=[...result.controls];
    } else if (horizontal && children.length) {
      const groups=rowGroups(children,inner,gap,props.flexWrap);
      const rowGap=amount(props.rowGap,amount(props.gap));
      for(const indices of groups){
        const assigned=rowWidths(indices.map(index=>children[index]!),inner,gap,props.flexWrap!==undefined&&props.flexWrap!=='nowrap');
        let cursor=0;
        const parts=indices.map((index,i)=>{
          const partWidth=assigned[i]!,x=cursor;cursor+=partWidth+gap;
          const child=children[index]!,sized=child&&typeof child==='object'&&!Array.isArray(child)?{...child,props:{...(child as ModUiElement).props,width:partWidth}}:child;
          const result=partWidth>0?render(sized,Math.max(1,partWidth),path+'.'+index,depth+1,childHeight):{lines:[],controls:[]};
          return {...result,x,width:partWidth,index};
        });
        const rows=Math.max(groups.length===1?targetHeight:0,...parts.map(part=>part.lines.length));
        if(props.alignItems!==undefined&&!['stretch','flex-start','center','flex-end'].includes(String(props.alignItems)))throw new Error('alignItems mod non supportato');
        const used=parts.reduce((sum,part)=>sum+part.width,0)+gap*Math.max(0,parts.length-1),free=Math.max(0,inner-used),y=lines.length;
        for(const [index,part]of parts.entries()){
          const child=children[part.index],own=child&&typeof child==='object'&&!Array.isArray(child)?(child as ModUiElement).props.alignSelf:undefined;
          if(own!==undefined&&!['auto','stretch','flex-start','center','flex-end'].includes(String(own)))throw new Error('alignSelf mod non valido');
          const align=own&&own!=='auto'?own:props.alignItems,offset=align==='center'?Math.floor((rows-part.lines.length)/2):align==='flex-end'?rows-part.lines.length:0;
          if(offset){part.lines=[...Array.from({length:offset},()=>''),...part.lines];part.controls=part.controls.map(control=>({...control,y:control.y+offset}));}
          part.x+=alignOffset(free,index,parts.length,props.justifyContent);
          if(props.flexDirection==='row-reverse')part.x=inner-part.x-part.width;
        }
        for(let row=0;row<rows;row++){
          let line='',x=0;for(const part of [...parts].sort((a,b)=>a.x-b.x)){if(!part.width)continue;line+=' '.repeat(Math.max(0,part.x-x))+padLine(fitLine(part.lines[row]??'',part.width,false),part.width);x=part.x+part.width;}lines.push(line);
        }
        controls.push(...parts.flatMap(part=>part.controls.map(control=>({...control,x:control.x+part.x,y:control.y+y}))));
        if(indices!==groups.at(-1))lines.push(...Array.from({length:rowGap},()=>''));
      }
    } else {
      const allocations: {keys:string[];cells:number;bytes:number}[]=[];
      const natural=children.map((value,index)=>{
        const before=new Set(keys),cells=graphicCells,bytes=graphicBytes;
        const result=render(value,inner,path+'.'+index,depth+1,childHeight);
        allocations.push({keys:[...keys].filter(key=>!before.has(key)),cells:graphicCells-cells,bytes:graphicBytes-bytes});return result;
      });
      const sizes=columnSizes(natural,children,targetHeight,gap);
      const measured=natural.map((original,index)=>{
        let part=original;const value=children[index];
        if(value&&typeof value==='object'&&!Array.isArray(value)&&(value as ModUiElement).type==='Box'&&sizes[index]!==part.lines.length){
          const node=value as ModUiElement,own=allocations[index]!;
          for(const key of own.keys)keys.delete(key);graphicCells-=own.cells;graphicBytes-=own.bytes;
          const margins=amount(node.props.marginTop,amount(node.props.marginY,amount(node.props.margin)))+amount(node.props.marginBottom,amount(node.props.marginY,amount(node.props.margin)));
          part=render({...node,props:{...node.props,height:Math.max(0,sizes[index]!-margins)}},inner,path+'.'+index,depth+1,childHeight);
        }
        return {...part,lines:[...part.lines.slice(0,sizes[index]),...Array.from({length:Math.max(0,sizes[index]!-part.lines.length)},()=> '')],controls:part.controls.filter(control=>control.y<sizes[index]!).map(control=>({...control,height:Math.min(control.height,sizes[index]!-control.y)}))};
      });
      const parts=props.flexDirection==='column-reverse'?measured.toReversed():measured;
      const orderedChildren=props.flexDirection==='column-reverse'?children.toReversed():children;
      const used=parts.reduce((sum,part)=>sum+part.lines.length,0)+gap*Math.max(0,parts.length-1),free=Math.max(0,targetHeight-used);
      if(props.alignItems!==undefined&&!['stretch','flex-start','center','flex-end'].includes(String(props.alignItems)))throw new Error('alignItems mod non supportato');
      let position=0;
      for(const [index,result]of parts.entries()){
        const justify=props.flexDirection==='column-reverse'?(props.justifyContent===undefined||props.justifyContent==='flex-start'?'flex-end':props.justifyContent==='flex-end'?'flex-start':props.justifyContent):props.justifyContent;
        const y=position+alignOffset(free,index,parts.length,justify);
        while(lines.length<y)lines.push('');
        const childWidth=Math.max(0,...result.lines.map(line=>terminalWidth(line))),spare=Math.max(0,inner-childWidth);
        const child=orderedChildren[index],own=child&&typeof child==='object'&&!Array.isArray(child)?(child as ModUiElement).props.alignSelf:undefined;
        if(own!==undefined&&!['auto','stretch','flex-start','center','flex-end'].includes(String(own)))throw new Error('alignSelf mod non valido');
        const align=own&&own!=='auto'?own:props.alignItems;
        const x=align==='center'?Math.floor(spare/2):align==='flex-end'?spare:0;
        lines.push(...result.lines.map(line=>' '.repeat(x)+line));controls.push(...result.controls.map(control=>({...control,x:control.x+x,y:control.y+y})));
        position+=result.lines.length+gap;
      }
      while(lines.length<targetHeight)lines.push('');
    }
    if(absolute.length){const placed=absoluteOverlay({lines,controls},absolute,inner,targetHeight||lines.length,(value,index,columns)=>render(value,columns,path+'.absolute.'+index,depth+1,targetHeight||lines.length));lines=[...placed.lines];controls=[...placed.controls];}
    if (lines.length > 2000) throw new Error("Pannello mod oltre 2000 righe");
    lines = [...Array.from({ length: top }, () => ""), ...lines.map(line => " ".repeat(left) + padLine(line, inner) + " ".repeat(right)), ...Array.from({ length: bottom }, () => "")];
    controls = controls.map(control => ({ ...control, x: control.x + left + (border ? 1 : 0), y: control.y + top + (border ? 1 : 0) }));
    if (border) {
      const chars = props.borderStyle === "double" ? ["╔", "═", "╗", "║", "╚", "╝"] : props.borderStyle === "round" ? ["╭", "─", "╮", "│", "╰", "╯"] : ["┌", "─", "┐", "│", "└", "┘"];
      lines = [theme.frame(chars[0]! + chars[1]!.repeat(Math.max(0, width - 2)) + chars[2]!), ...lines.map(line => theme.frame(chars[3]!) + padLine(line, Math.max(1, width - 2)) + theme.frame(chars[3]!)), theme.frame(chars[4]! + chars[1]!.repeat(Math.max(0, width - 2)) + chars[5]!)];
    }
    const clipped = paintBackground(lines.map(line => fitLine(line, width)), width, props.backgroundColor);
    return { lines: clipped, controls: controls.filter(control => control.x < width && control.y < clipped.length).map(control => ({ ...control, width: Math.min(control.width, width - control.x) })) };
  };
  const render=(child:ModUiChild,maxWidth:number,path:string,depth:number,availableHeight?:number):ModPaneBody=>{
    let props=child&&typeof child==='object'&&!Array.isArray(child)?(child as ModUiElement).props:{};
    if(!props||typeof props!=='object')throw new Error('Nodo UI mod non valido');
    if(props.display==='none')return {lines:[],controls:[]};
    for(const key of ['height','minHeight','maxHeight'])if(typeof props[key]==='string'){
      if(availableHeight===undefined)throw new Error('Altezza percentuale mod richiede un contenitore con altezza definita');
      props={...props,[key]:flexDimension(props[key],availableHeight,0)};
    }
    if(child&&typeof child==='object'&&!Array.isArray(child))child={...(child as ModUiElement),props};
    const left=amount(props.marginLeft,amount(props.marginX,amount(props.margin))),right=amount(props.marginRight,amount(props.marginX,amount(props.margin)));
    const top=amount(props.marginTop,amount(props.marginY,amount(props.margin))),bottom=amount(props.marginBottom,amount(props.marginY,amount(props.margin)));
    let {lines,controls}=renderNode(child,Math.max(1,maxWidth-left-right),path,depth);
    const minimum=heightValue(props.minHeight,0),maximum=heightValue(props.maxHeight,2000),target=Math.min(maximum,Math.max(minimum,heightValue(props.height,lines.length)));
    lines=lines.slice(0,target);
    controls=controls.filter(control=>control.y<target).map(control=>({...control,height:Math.min(control.height,target-control.y)}));
    if(lines.length<target)lines=[...lines,...Array.from({length:target-lines.length},()=> '')];
    const frame=[...Array.from({length:top},()=>''),...lines.map(line=>' '.repeat(left)+line),...Array.from({length:bottom},()=> '')].map(line=>fitLine(line,maxWidth));
    return {lines:frame,controls:clipPaneControls(controls.map(control=>({...control,x:control.x+left,y:control.y+top})),{x:0,y:0,width:maxWidth,height:frame.length})};
  };
  if(viewportHeight!==undefined)heightValue(viewportHeight,0);
  return render(root, Math.max(1, columns), "root", 0,viewportHeight);
}
