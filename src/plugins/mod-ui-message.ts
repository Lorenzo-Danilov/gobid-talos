import {isDeepStrictEqual} from 'node:util';
import {clientData} from './mod-client-data.js';
type Data=Record<string,unknown>;
export function uiMessageContinuation<T extends ((event:Data)=>Promise<unknown>)>(input:Data,next:T):T{
 return Object.assign(async(event:Data)=>{
  for(const key of ['surface','component','requestId','element','module'])if(!isDeepStrictEqual(event[key],input[key]))throw new Error('Identità ui.message immutabile: '+key);
  clientData(event.data);return next(event);
 },next) as T;
}
