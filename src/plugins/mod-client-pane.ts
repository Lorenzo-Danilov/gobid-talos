import {mountModGraphic} from "./mod-graphics.js";
import type {ExtensionPane} from '../extensions/types.js';
import {clientOwner,isClientCallback,ModClient} from './mod-client.js';
import type {ModUiChild,ModUiElement} from './mod-ui-tree.js';

export function withModClients(base:ExtensionPane,drawing:{component:string;requestId:string}):ExtensionPane{
 const graphicReleases=new Map<ModUiElement,()=>void>();
 const clients=new Map<string,ModClient>(),listeners=new Set<()=>void>();
 let tree:ModUiChild=null,outerDirty=true,lastViewport='',disposed=false;
 const changed=()=>{if(!disposed)for(const listener of listeners)listener();};
 const release=base.subscribe(()=>{outerDirty=true;changed();});
 const close=()=>{if(disposed)return;disposed=true;release();for(const release of graphicReleases.values())release();graphicReleases.clear();for(const client of clients.values())client.dispose();clients.clear();listeners.clear();};
 base.signal.addEventListener('abort',close,{once:true});
 return {...base,
  render:async(columns,rows,state)=>{
   base.signal.throwIfAborted();const viewport=JSON.stringify([columns,rows,state]);
   const redraw=outerDirty||viewport!==lastViewport;
   if(redraw){outerDirty=false;lastViewport=viewport;try{tree=await base.render(columns,rows,state) as ModUiChild;}catch(error){outerDirty=true;throw error;}}
   base.signal.throwIfAborted();const seen=new Set<string>(),graphicSeen=new Set<ModUiElement>();let visited=0,graphicBytes=0,graphicCells=0,images=0;
   const expand=async(child:ModUiChild,depth=0):Promise<ModUiChild>=>{
    if(++visited>1000||depth>20)throw new Error('Albero mod oltre i limiti');
    if(Array.isArray(child)){const children:ModUiChild[]=[];for(const value of child)children.push(await expand(value,depth+1));return children;}
    if(!child||typeof child!=='object')return child;
    const node=child as ModUiElement;
    if(node.type==='Raster'||node.type==='Image'){
     graphicCells+=Number(node.props.columns)*Number(node.props.rows);
     if(!Number.isSafeInteger(graphicCells)||graphicCells>262144||node.type==='Image'&&++images>32)throw Error('Budget grafico mod superato');
     graphicSeen.add(node);const mounted=await mountModGraphic(node,drawing.requestId,base.signal,changed);
     if(mounted)graphicReleases.set(node,mounted.release);
     const current=mounted?.node??node,source=current.props.source as Record<string,unknown>|undefined;
     const bytes=node.type==='Raster'?current.props.cells:source?.png??source?.rgba;
     graphicBytes+=typeof bytes==='string'?Math.ceil(bytes.length*3/4):0;
     if(graphicBytes>8*1024*1024)throw Error('Budget grafico mod superato');
     return current;
    }
    if(node.type==='Client'){
     const owner=clientOwner(node),key=node.props.key;
     if(!owner||typeof key!=='string'||!key||key.length>128||typeof node.props.module!=='string')throw new Error('Identità Client non valida');
     const address=owner.plugin+':'+key;if(seen.has(address))throw new Error('Chiave Client duplicata');seen.add(address);
     let client=clients.get(address);
     if(client&&((client.owner.plugin!==owner.plugin||client.owner.root!==owner.root||client.owner.signal!==owner.signal)||client.module!==node.props.module)){client.dispose();clients.delete(address);client=undefined;}
     if(!client){
      if(clients.size>=32)throw new Error('Massimo 32 Client per superficie');
      client=new ModClient(key,owner,{surface:'terminal',...drawing,module:node.props.module},base.signal,changed);
      clients.set(address,client);
      try{await client.load();}catch(error){client.dispose();clients.delete(address);throw error;}
     }
     if(redraw&&!client.signal.aborted)client.update(node.props.props);
     return client.render({width:node.props.width,height:node.props.height,flexGrow:node.props.flexGrow});
    }
    if(node.props?.children===undefined)return node;
    return {...node,props:{...node.props,children:await expand(node.props.children as ModUiChild,depth+1)}};
   };
   let result:ModUiChild;
   try{result=await expand(tree);base.signal.throwIfAborted();}
   catch(error){for(const release of graphicReleases.values())release();graphicReleases.clear();for(const client of clients.values())client.dispose();clients.clear();outerDirty=true;throw error;}
   for(const [key,client]of clients)if(!seen.has(key)){client.dispose();clients.delete(key);}
   for(const [node,release]of graphicReleases)if(!graphicSeen.has(node)){release();graphicReleases.delete(node);}
   return result;
  },
  invoke:async(event,key,value,callback)=>{if(isClientCallback(callback)){base.signal.throwIfAborted();callback(value);return;}return base.invoke(event,key,value,callback);},
  subscribe:listener=>{listeners.add(listener);return()=>{listeners.delete(listener);};},
  close:()=>{close();base.close();}
 };
}
