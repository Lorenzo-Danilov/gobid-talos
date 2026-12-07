import type {CompletionRequest} from '../core/types.js';
import {explicitModelBlocks,type ModelTextBlock} from '../core/model-text-blocks.js';
type Data=Record<string,unknown>;
export function compatModelBlocks(req:CompletionRequest,messages:unknown[],baseUrl:string):unknown[]{
  const blocks=explicitModelBlocks(req);if(!blocks)return messages;
  let host='';try{host=new URL(baseUrl).hostname.toLowerCase();}catch{return messages;}
  if(!['api.openai.com','openrouter.ai','generativelanguage.googleapis.com'].includes(host))return messages;
  const router=host==='openrouter.ai',model=req.model.replace(/^openai\//,'');
  const version=/^gpt-(\d+)(?:[.-](\d+))?(?:[.-]|$)/.exec(model);
  const openai=(host==='api.openai.com'||router&&req.model.startsWith('openai/'))&&version
    &&(Number(version[1])>5||Number(version[1])===5&&Number(version[2]??0)>=6);
  const ephemeral=router&&/^(?:anthropic|google)\//.test(req.model);
  const project=(parts:readonly ModelTextBlock[])=>parts.map(block=>({type:'text',text:block.text,
    ...(block.cache?(openai?{prompt_cache_breakpoint:{mode:'explicit'}}:ephemeral?{cache_control:{type:'ephemeral'}}:{}):{})}));
  const out=messages.map(message=>({...message as Data}));
  const last=out.at(-1);if(!last||last.role!=='user')throw Error('Blocchi modello senza prompt finale sul canale utente');
  last.content=project(blocks.prompt);
  if(req.system){
    const first=out[0];if(!first||first.role!=='system')throw Error('Blocchi modello senza sistema autorevole');
    first.content=project(blocks.system);
  }
  if(req.turnContext){
    const text=`[TALOS_LIVE_TURN_CONTEXT]\n${req.turnContext}\n[/TALOS_LIVE_TURN_CONTEXT]`;
    const index=out.findIndex(message=>message.role==='system'&&message.content===text);
    if(index>=0)out.push(...out.splice(index,1));
  }
  return out;
}
