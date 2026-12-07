import {decodeModPng} from '../tui/mod-png.js';
type Data=Record<string,unknown>;
export const MOD_IMAGE_MAX_BYTES=2_000_000;
export type ModImageReader=(path:string,signal:AbortSignal)=>Promise<string>;
export function externalModImage(source:unknown):source is Data{
  return !!source&&typeof source==='object'&&!Array.isArray(source)
    &&(Object.hasOwn(source,'file')||Object.hasOwn(source,'shm'));
}
export async function loadModImageSource(value:Data,read:ModImageReader,signal:AbortSignal,platform=process.platform):Promise<Data>{
  signal.throwIfAborted();const source={...value};
  if(['png','rgba','file','shm'].filter(key=>Object.hasOwn(source,key)).length!==1)throw Error('Sorgente Image non valida');
  const shared=Object.hasOwn(source,'shm'),path=shared?source.shm:source.file;
  if(typeof path!=='string'||!path||path.length>3072||/[\x00-\x1f\x7f]/.test(path))throw Error('Percorso Image non valido');
  if(shared&&(platform!=='linux'||!/^\/(?!\.{1,2}$)[A-Za-z0-9._-]{1,254}$/.test(path)))throw Error('Sorgente shm non supportata: serve un nome POSIX su Linux');
  if(!(shared?['rgba','rgb']:['png','rgba','rgb']).includes(String(source.format)))throw Error('Formato Image non valido');
  const dimension=(value:unknown)=>{if(!Number.isInteger(value)||Number(value)<1||Number(value)>2048)throw Error('Dimensioni Image non valide');return Number(value);};
  const width=source.format==='png'?0:dimension(source.width),height=source.format==='png'?0:dimension(source.height);
  if(width*height*4>MOD_IMAGE_MAX_BYTES)throw Error('Pixel Image oltre il limite');
  const encoded=await read(shared?'/dev/shm/'+path.slice(1):path,signal);signal.throwIfAborted();
  if(typeof encoded!=='string'||encoded.length>Math.ceil(MOD_IMAGE_MAX_BYTES/3)*4)throw Error('File Image oltre il limite');
  const bytes=Buffer.from(encoded,'base64');
  if(bytes.length>MOD_IMAGE_MAX_BYTES)throw Error('File Image oltre il limite');
  if(bytes.toString('base64')!==encoded)throw Error('Byte Image non validi');
  if(source.format==='png'){decodeModPng(bytes);return {png:encoded};}
  const channels=source.format==='rgb'?3:4;
  if(bytes.length!==width*height*channels)throw Error('Dimensione file Image non valida');
  if(channels===4)return {rgba:encoded,width,height};
  const rgba=Buffer.alloc(width*height*4);
  for(let at=0,pixel=0;at<bytes.length;at+=3,pixel+=4){bytes.copy(rgba,pixel,at,at+3);rgba[pixel+3]=255;}
  return {rgba:rgba.toString('base64'),width,height};
}
