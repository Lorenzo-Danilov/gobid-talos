import {decodeModPng} from './mod-png.js';
import {plainText,terminalWidth,wrapText} from './terminal-text.js';
const dimension=(value:unknown,max:number):number=>{if(!Number.isInteger(value)||Number(value)<1||Number(value)>max)throw new Error('Dimensione grafica mod non valida');return Number(value);};
const bytes=(value:unknown,limit:number):Buffer=>{
 if(typeof value!=='string'||value.length>Math.ceil(limit/3)*4||! /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value))throw new Error('Pixel mod base64 non validi');
 const data=Buffer.from(value,'base64');if(data.length>limit||data.toString('base64')!==value)throw new Error('Pixel mod base64 non validi');return data;
};
const color=(value:number,background=false)=>{
 if(value===0x1000000)return '\x1b['+(background?'49':'39')+'m';
 if(value>0xffffff)throw new Error('Colore Raster mod non valido');
 return '\x1b['+(background?'48':'38')+';2;'+[(value>>>16)&255,(value>>>8)&255,value&255].join(';')+'m';
};
export function renderRaster(props:Readonly<Record<string,unknown>>,width:number):readonly string[]{
 if(typeof props.key!=='string'||!props.key)throw new Error('Raster richiede una key');
 const columns=dimension(props.columns,512),rows=dimension(props.rows,256),data=bytes(props.cells,512*256*12);
 if(data.length!==columns*rows*12)throw new Error('Numero celle Raster non valido');
 const lines:string[]=[];
 for(let y=0;y<rows;y++){
  let line='';
  for(let x=0;x<columns;x++){
   const at=(y*columns+x)*12,point=data.readUInt32LE(at),character=String.fromCodePoint(Math.min(point,0x10ffff));
   if(point>0xffff||/[\p{Cc}\p{Cf}\p{Cs}\p{Cn}]/u.test(character)||terminalWidth(character)!==1)throw new Error('Carattere Raster non valido alla cella '+(y*columns+x));
   const fg=color(data.readUInt32LE(at+4)),bg=color(data.readUInt32LE(at+8),true);
   if(x<width)line+=fg+bg+character;
  }
  lines.push(line+'\x1b[0m');
 }
 return lines;
}

export function renderModImage(props:Readonly<Record<string,unknown>>,width:number):readonly string[]{
 const columns=dimension(props.columns,255),rows=dimension(props.rows,255);
 if(typeof props.alt!=='string'||props.alt.length>64000)throw new Error('Image richiede alt testuale');
 const source=props.source as Record<string,unknown>|undefined;
 if(!source||typeof source!=='object'||Array.isArray(source)||['png','rgba','file','shm'].filter(key=>Object.hasOwn(source,key)).length!==1)throw new Error('Sorgente Image non valida');
 const decoded=Object.hasOwn(source,'png')?decodeModPng(bytes(source.png,2*1024*1024)):undefined;
 if(!Object.hasOwn(source,'rgba')&&!decoded){
  if(typeof source.file==='string'){
   if(!source.file||source.file.length>3072||/[\x00-\x1f\x7f]/.test(source.file)||!['png','rgba','rgb'].includes(String(source.format)))throw new Error('Sorgente file Image non valida');
  }else if(typeof source.shm==='string'){
   if(!/^\/[A-Za-z0-9._-]{1,254}$/.test(source.shm)||!['rgba','rgb'].includes(String(source.format)))throw new Error('Sorgente shm Image non valida');
  }else throw new Error('Sorgente Image non supportata');
  const alt=wrapText(plainText(props.alt),Math.min(columns,width),true,rows);
  return Array.from({length:rows},(_,index)=>alt[index]??'');
 }
 const imageWidth=decoded?.width??dimension(source.width,2048),imageHeight=decoded?.height??dimension(source.height,2048),data=decoded?.rgba??bytes(source.rgba,2*1024*1024);
 if(data.length!==imageWidth*imageHeight*4)throw new Error('Dimensione pixel RGBA non valida');
 return Array.from({length:rows},(_,y)=>{
  let line='';for(let x=0;x<Math.min(columns,width);x++){
   const at=(Math.floor(y*imageHeight/rows)*imageWidth+Math.floor(x*imageWidth/columns))*4,alpha=data[at+3]!;
   if(!alpha){line+='\x1b[49m ';continue;}
   const rgb=[0,1,2].map(offset=>Math.round(data[at+offset]!*alpha/255));
   line+=color((rgb[0]!<<16)|(rgb[1]!<<8)|rgb[2]!,true)+' ';
  }
  return line+'\x1b[0m';
 });
}
