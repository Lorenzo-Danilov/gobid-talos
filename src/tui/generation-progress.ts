import {ProgramPreparation,type PreparedFile} from "./program-preparation.js";
import {FileContentStream,type LiveScriptText} from './file-content-stream.js';
import type {AgentEvent} from '../core/types.js';
import {tr} from './i18n.js';
import {generationActivity,preparedScriptKind,type PreparedScriptKind} from './generation-activity.js';

export interface PreparedScript {readonly kind:PreparedScriptKind;readonly live?:LiveScriptText}
export interface GenerationProgress {tokens:number;estimated:boolean;activity?:string;active:boolean;files?:readonly PreparedFile[];scripts?:readonly PreparedScript[];phase?:'waiting'|'reasoning'|'text'|'tool'}
const patchedPath=(json:string):string|undefined=>[...json.matchAll(/\*\*\* (?:Add|Update|Delete) File: ([^"\\]+)\\n/g)].at(-1)?.[1]?.trim();
const FILE_TOOLS:ReadonlySet<string>=new Set(['write_file','edit_file','execute','tool_invoke','run_program']);
export class GenerationProgressTracker {
  private characters=0;
  private completed=0;
  private approximate=false;
  private active=false;
  private phase:GenerationProgress["phase"];
  private activity:string|undefined;
  private tools=new Map<number,{name:string;probe:string;path?:string;operation?:string;program?:ProgramPreparation;content?:FileContentStream}>();
  constructor(private readonly options:{parseArguments?:boolean}={}){}
  setParseArguments(parse:boolean):void{this.options.parseArguments=parse;}
  private snapshot():GenerationProgress{
    const files=new Map<string,PreparedFile>();
    const live=new Map([...this.tools.values()].flatMap(entry=>[...entry.content?.files()??[]]));
    for(const entry of this.tools.values()){
      const operation=entry.operation??entry.name;
      if(['write_file','edit_file','image_generate','apply_patch'].includes(operation)&&entry.path)files.set(entry.path,{path:entry.path,operation:operation==='edit_file'||operation==='apply_patch'?'edit':'write'});
      if(operation==='run_program')for(const file of entry.program?.files??[])if(files.size<64)files.set(file.path,file);
    }
    const scripts=[...this.tools.values()].flatMap(entry=>{
      const kind=preparedScriptKind(entry.operation??entry.name),live=kind&&entry.content?.script();
      return kind?[{kind,...(live?{live}:{})}]:[];
    });
    return {...(scripts.length?{scripts}:{}),phase:this.phase,files:[...files.values()].map(file=>live.has(file.path)?{...file,live:live.get(file.path)!}:file),tokens:this.completed+Math.ceil(this.characters/4),estimated:this.approximate||this.characters>0,active:this.active,activity:this.activity};}
  observe(event:AgentEvent):GenerationProgress|null|undefined{
    if(event.type==='turn_start'){this.phase='waiting';this.characters=0;this.tools.clear();this.active=true;this.activity=undefined;return this.snapshot();}
    if(event.type==='text'||event.type==='reasoning'){
      this.characters+=event.delta.length;this.active=true;this.phase=event.type==='reasoning'?'reasoning':'text';
      this.activity=event.type==='reasoning'?tr('Ragionamento in corso','Thinking'):tr('Scrive la risposta','Writing response');return this.snapshot();
    }
    if(event.type==='tool_delta'){
      this.phase='tool';this.characters+=event.delta.length;this.active=true;
      if(!this.tools.has(event.index)&&this.tools.size>=32)this.tools.delete(this.tools.keys().next().value!);
      const entry=this.tools.get(event.index)??{name:event.name,probe:''};
      entry.name=event.name||entry.name||'';
      if(this.options.parseArguments===false){
        if(entry.path===undefined&&entry.probe.length<4096){
          entry.probe+=event.delta.slice(0,4096-entry.probe.length);
          const match=/(?:^|[,{])\s*"(?:path|file_path)"\s*:\s*("(?:\\.|[^"\\])*")/.exec(entry.probe);
          if(match)try{entry.path=JSON.parse(match[1]!) as string;}catch{}
        }
        this.activity=generationActivity(entry.name,entry.path);this.tools.set(event.index,entry);
        return {...this.snapshot(),activity:this.activity};
      }
      const scan=entry.probe+event.delta;
      const field=(name:string):string|undefined=>{
        const pattern=new RegExp('(?:^|[,{])\\s*"'+name+'"\\s*:\\s*("(?:\\\\.|[^"\\\\])*")');
        const match=pattern.exec(scan.slice(0,4096))??pattern.exec(scan.slice(-4096));
        try{return match?JSON.parse(match[1]!) as string:undefined;}catch{return undefined;}
      };
      entry.path=(entry.name==='apply_patch'?patchedPath(scan):field('path')??field('file_path'))??entry.path;
      if(['execute','tool_invoke'].includes(entry.name.replace(/^(?:functions|tools)\./,'')))
        entry.operation??=field('tool')??field('name')??(field('mode')==='program'?'run_program':undefined);
      if(['execute','tool_invoke','run_program'].includes(entry.name.replace(/^(?:functions|tools)\./,''))){
        if(!entry.program){entry.program=new ProgramPreparation(entry.name!=='run_program');entry.program.push(scan);}
        else entry.program.push(event.delta);
      }
      if(FILE_TOOLS.has(entry.name.replace(/^(?:functions|tools)\./,''))||preparedScriptKind(entry.name)){
        if(!entry.content){entry.content=new FileContentStream();entry.content.push(scan);}
        else entry.content.push(event.delta);
      }
      entry.probe=Buffer.from(scan.slice(-4096),'utf16le').toString('utf16le');
      this.activity=generationActivity(entry.operation??entry.name,entry.path);this.tools.set(event.index,entry);
      const snapshot=this.snapshot();
      if((entry.operation??entry.name)==='run_program'&&snapshot.files?.length)this.activity=snapshot.files.length===1?tr('Prepara {count} file','Preparing {count} file',{count:1}):tr('Prepara {count} file','Preparing {count} files',{count:snapshot.files.length});
      return {...snapshot,activity:this.activity};
    }
    if(event.type==='turn_end'){
      if(event.usage&&Number.isFinite(event.usage.outputTokens))this.completed+=event.usage.outputTokens;
      else{this.completed+=Math.ceil(this.characters/4);this.approximate ||= this.characters>0;}
      this.characters=0;this.active=false;this.phase=undefined;this.activity=undefined;this.tools.clear();return this.snapshot();
    }
    if(event.type==='tool_call'){this.active=false;this.phase=undefined;this.activity=undefined;return this.snapshot();}
    if(event.type==='done'||event.type==='error'){this.tools.clear();this.active=false;return null;}
    return undefined;
  }
}
export function generationTokenLabel(progress:GenerationProgress|undefined|null, compact=false):string {
  if (!progress || progress.tokens <= 0) return '';
  const count = progress.tokens;
  const number = compact && count >= 1000
    ? (count >= 1_000_000 ? count / 1_000_000 : count / 1000).toFixed(1).replace(/\.0$/, '') + (count >= 1_000_000 ? 'M' : 'k')
    : count.toLocaleString();
  return (progress.estimated?'~':'') + number + (compact?' token':' token output');
}
