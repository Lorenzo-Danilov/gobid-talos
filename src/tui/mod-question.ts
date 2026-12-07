import type {ExtensionPane} from '../extensions/types.js';
import type {ModUiChild,ModUiElement} from '../plugins/mod-ui-tree.js';
import {Fragment} from '../plugins/mod-ui-tree.js';
import type {TuiTheme} from './branding.js';
import type {TerminalScreen} from './terminal-screen.js';
import {ModPaneScreen} from './mod-pane-screen.js';

export function bindQuestionControls(tree:ModUiChild,choices:readonly string[]|undefined,
  answer:(value:string|null)=>void,draft:{text:string;selection?:string}):ModUiChild {
  let count=0;
  const valid=(value:unknown):value is string=>typeof value==='string'&&value.length<=256000&&!/[\x00-\x08\x0b-\x1f\x7f]/.test(value);
  const walk=(child:ModUiChild,depth=0):ModUiChild=>{
    if(++count>1000||depth>20)throw Error('Domanda grafica oltre i limiti');
    if(Array.isArray(child))return child.map(value=>walk(value,depth+1));
    if(!child||typeof child!=='object')return child;
    const node=child as ModUiElement,p=node.props;
    if(node.type!==Fragment&&!['Box','Text','Code','Markdown','Button','Input','Select'].includes(String(node.type)))throw Error('Controllo della domanda non supportato');
    if(!p||Object.values(p).some(value=>typeof value==='function'))throw Error('Callback della domanda riservata al client');
    const props:Record<string,unknown>={...p};
    if(node.type==='Button'){
      if(p.action==='cancel')props.onPress=()=>answer(null);
      else if(p.action==='submit')props.onPress=()=>{if(draft.text.trim())answer(draft.text);else if(draft.selection)answer(draft.selection);};
      else{
        if(!valid(p.value)||choices?.length&&!choices.includes(p.value))throw Error('Risposta non presente nelle opzioni native');
        props.onPress=()=>answer(p.value as string);
      }
    }else if(node.type==='Input'){
      props.value=draft.text;
      props.onInput=(value:unknown)=>{if(valid(value))draft.text=value;};
      props.onSubmit=(value:unknown)=>{if(valid(value)&&value.trim())answer(value);};
    }else if(node.type==='Select'){
      if(!Array.isArray(p.options)||!p.options.length||p.options.some(option=>!option||typeof option!=='object'||!valid(option.value)||choices?.length&&!choices.includes(option.value)))throw Error('Opzioni grafiche diverse da quelle native');
      const values=p.options as {value:string}[];
      props.value=draft.selection&&values.some(option=>option.value===draft.selection)?draft.selection:p.value??values[0]!.value;
      props.onSelect=(value:unknown)=>{if(valid(value)&&values.some(option=>option.value===value))draft.selection=value;};
      props.onSubmit=()=>{const value=draft.selection??props.value;if(valid(value)&&values.some(option=>option.value===value))answer(value);};
    }
    if(p.children!==undefined)props.children=walk(p.children as ModUiChild,depth+1);
    return {...node,props};
  };
  return walk(tree);
}

interface QuestionOptions {owner?:object;title:string;tree:ModUiChild;choices?:readonly string[];signal:AbortSignal;
  theme:TuiTheme;show(screen:TerminalScreen):void;dismiss(screen:TerminalScreen):void;refresh():void;
  subscribe(changed:()=>void,signal:AbortSignal):()=>void;
  render():Promise<{title:string;tree?:ModUiChild}>}
type QuestionResult = {answer:string|null}|{fallback:true};
const owners = new WeakMap<object,Promise<void>>();
export async function showModQuestion(options:QuestionOptions):Promise<QuestionResult>{
  if(!options.owner)return showQuestionNow(options);
  const owner=options.owner,previous=owners.get(owner)??Promise.resolve();
  let release!:()=>void;const slot=new Promise<void>(resolve=>{release=resolve;}),tail=previous.then(()=>slot);
  owners.set(owner,tail);void tail.then(()=>{if(owners.get(owner)===tail)owners.delete(owner);});
  try{
    await new Promise<void>((resolve,reject)=>{
      const abort=()=>{options.signal.removeEventListener("abort",abort);reject(options.signal.reason??Error("Domanda annullata"));};
      if(options.signal.aborted){abort();return;}
      options.signal.addEventListener("abort",abort,{once:true});
      void previous.then(()=>{options.signal.removeEventListener("abort",abort);resolve();});
    });
    return await showQuestionNow(options);
  }finally{release();}
}
async function showQuestionNow(options:QuestionOptions):Promise<QuestionResult>{
  const controller=new AbortController(),signal=AbortSignal.any([options.signal,controller.signal]);
  signal.throwIfAborted();
  const draft={text:''},listeners=new Set<()=>void>();let tree=options.tree,settled=false;
  let complete!:(value:{answer:string|null}|{fallback:true})=>void;
  const result=new Promise<{answer:string|null}|{fallback:true}>(resolve=>{complete=resolve;});
  const finish=(value:{answer:string|null}|{fallback:true})=>{if(settled)return;settled=true;complete(value);controller.abort();};
  const answer=(value:string|null)=>finish({answer:value});
  bindQuestionControls(tree,options.choices,answer,draft);
  const release=options.subscribe(()=>{for(const changed of listeners)changed();},signal);
  const pane:ExtensionPane={id:'talos:question',title:options.title,signal,
    render:async()=>{
      const presentation=await options.render();signal.throwIfAborted();
      if(!presentation.tree){finish({fallback:true});return null;}
      try{const next=bindQuestionControls(presentation.tree,options.choices,answer,draft);tree=presentation.tree;return next;}
      catch{return bindQuestionControls(tree,options.choices,answer,draft);}
    },
    invoke:async(_event,_key,value,callback)=>{signal.throwIfAborted();if(typeof callback==='function')await callback(value);},
    subscribe:changed=>{listeners.add(changed);return()=>listeners.delete(changed);},
    close:()=>finish({answer:null}),requestClose:async()=>{finish({answer:null});return true;}};
  const screen=new ModPaneScreen(pane,()=>options.theme,options.refresh,undefined,()=>finish({answer:null}));
  const abort=()=>finish({answer:null});options.signal.addEventListener('abort',abort,{once:true});
  try{options.signal.throwIfAborted();options.show(screen);return await result;}
  finally{options.signal.removeEventListener('abort',abort);release();listeners.clear();controller.abort();screen.dispose();options.dismiss(screen);}
}
