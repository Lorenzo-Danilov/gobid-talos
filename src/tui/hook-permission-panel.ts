import type {HookPermissionPrompt} from '../core/types.js';
import type {TuiTheme} from './branding.js';
import {highlightCommand} from './command-transcript.js';
import {fitLine,padLine,plainText,wrapText} from './terminal-text.js';
import {themePanel, filledRow} from "./panel-kit.js";
import {tr} from './i18n.js';
import {showInvisibles} from './visible-invisibles.js';
interface Row {text:string;tone?:'command'|'warning'|'muted'}
const toolName=(name:string)=>({bash:'Bash',write_file:'Write',edit_file:'Edit',read_file:'Read'} as Record<string,string>)[name]??name;
export function renderHookPermissionPanel(opts:{prompt:HookPermissionPrompt;options:readonly {label:string;detail:string}[];index:number;columns:number;rows:number;theme:TuiTheme;details?:boolean;offset?:number}){
  const {theme:t,prompt}=opts,width=Math.max(4,opts.columns-2),inner=Math.max(1,width-4),limit=Math.max(1,opts.rows-1);
  const palette=themePanel(t);
  const paint=(text:string,selected=false)=>' '+filledRow(text,width,selected?palette.focus:palette.card,palette.text);
  const wrap=(text:string)=>wrapText(showInvisibles(plainText(text)),inner,true,10000);
  const label=toolName(prompt.tool);
  const title=(prompt.tool==='bash'?tr('Comando Bash','Bash command'):tr('Operazione {tool}','{tool} operation',{tool:label}))+(prompt.agent?' · '+plainText(prompt.agent):'');
  const footer=wrap(tr('↑↓ / click · Invio conferma · Esc annulla · Tab dettagli','↑↓ / click · Enter confirm · Esc cancel · Tab details')).slice(0,2);
  const question=tr('Vuoi procedere?','Do you want to proceed?');
  const available=Math.max(1,limit-1-1-opts.options.length-footer.length);
  const command:Row[]=wrap(prompt.command).map(text=>({text,tone:'command'}));
  const warnings:Row[]=prompt.hooks.flatMap(hook=>[
    ...wrap(tr('Hook {event}:{tool} richiede conferma:','Hook {event}:{tool} requires confirmation:',{event:hook.event,tool:label})).map(text=>({text,tone:'warning' as const})),
    ...wrap(hook.reason).map(text=>({text,tone:'warning' as const})),
    ...(hook.source?wrap('['+hook.source+']').map(text=>({text,tone:'muted' as const})):[]),
  ]);
  const description:Row[]=prompt.description?wrap(prompt.description).map(text=>({text,tone:'muted'})):[];
  const divider:Row={text:'-'.repeat(inner),tone:'muted'};
  const source:Row[]=[...description,...description.length?[divider]:[],...command,divider,...warnings];
  const maxOffset=Math.max(0,source.length-available),offset=opts.details?Math.max(0,Math.min(maxOffset,opts.offset??0)):0;
  let body:Row[];
  if(opts.details||source.length<=available)body=source.slice(offset,offset+available);
  else{
    const descriptionCount=available>=12?Math.min(2,description.length):0;
    const reasonBudget=Math.max(1,Math.min(warnings.length,Math.ceil((available-descriptionCount)/2)));
    const commandBudget=Math.max(1,available-descriptionCount-reasonBudget-1);
    const commandPreview=command.slice(0,commandBudget),warningPreview=warnings.slice(0,reasonBudget);
    if(command.length>commandBudget&&commandBudget>1)commandPreview[commandPreview.length-1]={text:tr('… Tab: comando completo','… Tab: full command'),tone:'muted'};
    if(warnings.length>reasonBudget&&reasonBudget>=3&&prompt.hooks.length===1&&prompt.hooks[0]?.source)warningPreview[warningPreview.length-1]=warnings.at(-1)!;
    body=[...description.slice(0,descriptionCount),...commandPreview,divider,...warningPreview].slice(0,available);
    if(available<5&&warnings.length>1)body[body.length-1]=warnings[1]!;
  }
  const lines=[paint(t.accent(t.bold('  '+title))),...body.map(row=>paint('  '+(row.tone==='command'?highlightCommand(row.text,t):row.tone==='warning'?t.yellow(row.text):t.muted(row.text)))),paint(question)];
  const optionRows:number[]=[],optionRanges:{start:number;end:number;index:number}[]=[];
  opts.options.forEach((option,index)=>{
    const row=lines.length;optionRows[index]=row;optionRanges.push({start:row,end:row+1,index});
    lines.push(paint(`${index===opts.index?'>':' '} ${index+1}. ${option.label}`,index===opts.index));
  });
  lines.push(...footer.map(text=>paint(t.muted(text))));
  return{lines:lines.slice(0,limit),optionRows,optionRanges,maxOffset};
}
