import type { ModUiElement } from "./mod-ui-tree.js";
import { renderRaster, renderModImage } from "../tui/mod-pane-raster.js";
import {externalModImage} from './mod-image-source.js';

type Data = Record<string, unknown>;
interface Mounted {
  requestId: string; key: string; node: ModUiElement; frame?: Data;
  signal: AbortSignal; changed(): void;
  revision:number;release():void;
}
const owners = new WeakMap<ModUiElement, ModGraphics>();

export class ModGraphics {
  private readonly mounted = new Set<Mounted>();
  private readonly readers=new WeakMap<ModUiElement,(source:Data,signal:AbortSignal)=>Promise<Data>>();
  private readonly initial=new WeakMap<ModUiElement,Promise<Data>>();
  constructor(private readonly lifetime: AbortSignal) {
    lifetime.addEventListener("abort", () => {for(const entry of this.mounted)entry.release();}, { once: true });
  }
  own(node: ModUiElement,read?:(source:Data,signal:AbortSignal)=>Promise<Data>): ModUiElement { owners.set(node, this);if(read)this.readers.set(node,read);return node; }
  private async source(node:ModUiElement,source:Data,signal:AbortSignal):Promise<Data>{
    const read=this.readers.get(node);if(!read)throw Error('Lettura Image non disponibile');
    this.lifetime.throwIfAborted();signal.throwIfAborted();
    const result=await read(source,AbortSignal.any([this.lifetime,signal]));
    this.lifetime.throwIfAborted();signal.throwIfAborted();return result;
  }
  async mount(node: ModUiElement, requestId: string, signal: AbortSignal, changed: () => void): Promise<{ node: ModUiElement; release(): void }> {
    this.lifetime.throwIfAborted();signal.throwIfAborted();
    const key = node.props.key;
    let entry=typeof key==='string'&&key?[...this.mounted].find(value=>value.signal===signal&&value.requestId===requestId&&value.key===key):undefined;
    if (entry && entry.node !== node) { entry.release(); entry = undefined; }
    if (!entry&&typeof key==='string'&&key) {
      const release=()=>{this.mounted.delete(mounted);signal.removeEventListener('abort',release);};
      const mounted:Mounted={requestId,key,node,signal,changed,revision:0,release};
      entry=mounted;this.mounted.add(entry);signal.addEventListener('abort',release,{once:true});
    }
    let source=node.props.source;
    if(node.type==='Image'&&externalModImage(source)&&!entry?.frame){
      try{
        let pending=this.initial.get(node);if(!pending){pending=this.source(node,source,signal);this.initial.set(node,pending);}
        source=await pending;
      }catch{this.lifetime.throwIfAborted();signal.throwIfAborted();}
    }
    this.lifetime.throwIfAborted();signal.throwIfAborted();
    return {node:{...node,props:{...node.props,...(source!==undefined?{source}:{}),...entry?.frame}},release:entry?.release??(()=>{})};
  }
  blit(input: Data): Data|Promise<Data> {
    this.lifetime.throwIfAborted();
    const matches = [...this.mounted].filter(value => !value.signal.aborted && value.requestId === input.requestId && value.key === input.key);
    if(matches.length>1)return {deny:"Indirizzo grafico ambiguo"};
    const entry=matches[0];
    if (!entry) return { deny: "Nessun elemento grafico proprio montato a questo indirizzo" };
    const props = entry.node.props;
    if (input.columns !== undefined && input.columns !== props.columns || input.rows !== undefined && input.rows !== props.rows)
      return { deny: "Dimensioni diverse dall'elemento montato" };
    const raster = entry.node.type === "Raster";
    if (raster ? typeof input.cells !== "string" || input.source !== undefined : !input.source || input.cells !== undefined)
      return { deny: "Tipo di frame diverso dall'elemento montato" };
    const frame = raster ? { cells: input.cells } : { source: input.source };
    const revision=++entry.revision;
    const commit=(frame:Data):Data=>{
      if(this.lifetime.aborted||entry.signal.aborted||!this.mounted.has(entry))return {deny:'Elemento grafico chiuso'};
      if(entry.revision!==revision)return {};
      try{if(raster)renderRaster({...props,...frame},1);else renderModImage({...props,...frame},1);}
      catch(error){return {deny:error instanceof Error?error.message:'Frame non valido'};}
      entry.frame=frame;entry.changed();return {};
    };
    if(!raster&&externalModImage(input.source)){
      return this.source(entry.node,input.source,entry.signal).then(source=>commit({source}),error=>({deny:error instanceof Error?error.message:'Lettura frame fallita'}));
    }
    return commit(frame);
  }
}

export function mountModGraphic(node: ModUiElement, requestId: string, signal: AbortSignal, changed: () => void) {
  return owners.get(node)?.mount(node, requestId, signal, changed);
}
