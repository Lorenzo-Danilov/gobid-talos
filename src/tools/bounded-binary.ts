import {open} from 'node:fs/promises';
import {constants} from 'node:fs';

export async function readBoundedBinary(path:string,limit:number,signal:AbortSignal):Promise<Buffer>{
  signal.throwIfAborted();
  const file=await open(path,constants.O_RDONLY|(constants.O_NONBLOCK??0)|(constants.O_NOFOLLOW??0));
  try{
    signal.throwIfAborted();const before=await file.stat();
    if(!before.isFile()||before.size>limit)throw Error('Lettura binaria richiede un file regolare entro il limite');
    const bytes=Buffer.alloc(limit+1);let used=0;
    while(used<bytes.length){
      signal.throwIfAborted();const result=await file.read(bytes,used,Math.min(65536,bytes.length-used),null);
      if(!result.bytesRead)break;used+=result.bytesRead;
    }
    signal.throwIfAborted();const after=await file.stat();
    if(used>limit)throw Error('Lettura binaria oltre il limite');
    if(before.size!==after.size||before.mtimeMs!==after.mtimeMs||after.size!==used)throw Error('File binario cambiato durante la lettura');
    return bytes.subarray(0,used);
  }finally{await file.close();}
}
